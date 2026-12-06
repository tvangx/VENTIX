import { Injectable } from "@nestjs/common";
import { SqlExecutor } from "@ticketing/outbox-inbox";
import { uuidv7 } from "uuidv7";
import { DisputeRow } from "./escrow.dto";

const disputeColumns =
  "id,resale_order_id,opened_by,request_key,reason,status,decision,resolution,version";

export interface ReleasedEscrow {
  id: string;
  resale_order_id: string;
  listing_id: string;
  payment_id: string;
  amount_vnd: string;
  organizer_id: string | null;
  release_reason: string;
  seller_id: string;
}

export interface LockedEscrow {
  id: string;
  resale_order_id: string;
  listing_id: string;
  payment_id: string;
  seller_id: string;
  amount_vnd: string;
  status: string;
  disputed: boolean;
  organizer_id: string | null;
  version: number;
}

@Injectable()
export class EscrowRepository {
  /** Mốc kết thúc sự kiện từ event.lifecycle; chỉ nhận bản mới hơn. */
  async upsertEvent(
    executor: SqlExecutor,
    id: string,
    endAt: string | null,
    version: number,
    cancelled: boolean,
  ): Promise<void> {
    if (cancelled) {
      // EventCancelled không mang end_at và có thể đến trước mọi snapshot: ghi nhận cờ hủy cả khi chưa biết sự kiện.
      await executor.query(
        `INSERT INTO resale_events (id,end_at,event_version,cancelled) VALUES ($1::uuid,NULL,0,true)
         ON CONFLICT (id) DO UPDATE SET cancelled=true,updated_at=now() RETURNING id`,
        [id],
      );
      return;
    }
    if (!endAt) return;
    await executor.query(
      `INSERT INTO resale_events (id,end_at,event_version) VALUES ($1::uuid,$2::timestamptz,$3)
       ON CONFLICT (id) DO UPDATE SET end_at=EXCLUDED.end_at,event_version=EXCLUDED.event_version,updated_at=now()
       WHERE resale_events.event_version<EXCLUDED.event_version RETURNING id`,
      [id, endAt, version],
    );
  }

  /** Check-in của người mua: chỉ escrow của đơn mới nhất còn hiệu lực của vé đó. */
  async markCheckedIn(executor: SqlExecutor, ticketId: string, at: string): Promise<void> {
    await executor.query(
      `UPDATE escrow_holds SET buyer_checked_in_at=$2::timestamptz,version=version+1,updated_at=now()
       WHERE status='HELD' AND buyer_checked_in_at IS NULL AND resale_order_id=(
         SELECT id FROM resale_orders WHERE ticket_id=$1::uuid AND status IN ('PAID','COMPLETED')
         ORDER BY created_at DESC,id DESC LIMIT 1) RETURNING id`,
      [ticketId, at],
    );
  }

  /**
   * Giải ngân: điều kiện nằm trên chính hàng escrow (HELD, không khiếu nại) nên bị đánh giá lại sau khi khóa.
   * Chỉ đơn đã chuyển quyền (COMPLETED); sự kiện đã hủy không giải ngân theo thời gian.
   */
  async releaseDue(
    executor: SqlExecutor,
    limit: number,
    delayHours: number,
  ): Promise<ReleasedEscrow[]> {
    return executor.query<ReleasedEscrow>(
      `UPDATE escrow_holds e SET status='RELEASED',released_at=now(),version=e.version+1,updated_at=now(),
         release_reason=CASE WHEN e.buyer_checked_in_at IS NOT NULL THEN 'BUYER_CHECKED_IN' ELSE 'EVENT_ENDED' END
       WHERE e.id IN (
         SELECT x.id FROM escrow_holds x JOIN resale_orders o ON o.id=x.resale_order_id
         LEFT JOIN resale_events ev ON ev.id=x.event_id
         WHERE x.status='HELD' AND NOT x.disputed AND o.status='COMPLETED'
           AND (x.buyer_checked_in_at IS NOT NULL
             OR (ev.end_at IS NOT NULL AND NOT ev.cancelled AND ev.end_at + ($2::double precision * interval '1 hour') <= now()))
         ORDER BY x.created_at,x.id LIMIT $1 FOR UPDATE OF x SKIP LOCKED)
       AND e.status='HELD' AND NOT e.disputed
       RETURNING e.id,e.resale_order_id,e.listing_id,e.payment_id,e.amount_vnd::text,e.organizer_id,e.release_reason,e.seller_id`,
      [limit, delayHours],
    );
  }

  async lockEscrow(executor: SqlExecutor, orderId: string): Promise<LockedEscrow | undefined> {
    const [row] = await executor.query<LockedEscrow>(
      "SELECT id,resale_order_id,listing_id,payment_id,seller_id,amount_vnd::text,status,disputed,organizer_id,version FROM escrow_holds WHERE resale_order_id=$1::uuid FOR UPDATE",
      [orderId],
    );
    return row;
  }
  async setDisputed(
    executor: SqlExecutor,
    id: string,
    version: number,
    disputed: boolean,
  ): Promise<boolean> {
    const rows = await executor.query(
      "UPDATE escrow_holds SET disputed=$3,version=version+1,updated_at=now() WHERE id=$1::uuid AND status='HELD' AND version=$2 RETURNING id",
      [id, version, disputed],
    );
    return rows.length === 1;
  }
  async adminRelease(executor: SqlExecutor, id: string, version: number): Promise<boolean> {
    const rows = await executor.query(
      "UPDATE escrow_holds SET status='RELEASED',released_at=now(),release_reason='ADMIN',disputed=false,version=version+1,updated_at=now() WHERE id=$1::uuid AND status='HELD' AND version=$2 RETURNING id",
      [id, version],
    );
    return rows.length === 1;
  }

  async disputeByRequest(
    executor: SqlExecutor,
    openedBy: string,
    key: string,
  ): Promise<DisputeRow | undefined> {
    const [row] = await executor.query<DisputeRow>(
      `SELECT ${disputeColumns} FROM resale_disputes WHERE opened_by=$1::uuid AND request_key=$2::uuid`,
      [openedBy, key],
    );
    return row;
  }
  async openDispute(
    executor: SqlExecutor,
    orderId: string,
    openedBy: string,
    key: string,
    reason: string,
  ): Promise<DisputeRow> {
    const [row] = await executor.query<DisputeRow>(
      `INSERT INTO resale_disputes (id,resale_order_id,opened_by,request_key,reason,status)
       VALUES ($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,'OPEN') RETURNING ${disputeColumns}`,
      [uuidv7(), orderId, openedBy, key, reason],
    );
    return row;
  }
  async lockDispute(executor: SqlExecutor, id: string): Promise<DisputeRow | undefined> {
    const [row] = await executor.query<DisputeRow>(
      `SELECT ${disputeColumns} FROM resale_disputes WHERE id=$1::uuid FOR UPDATE`,
      [id],
    );
    return row;
  }
  async resolveDispute(
    executor: SqlExecutor,
    dispute: DisputeRow,
    adminId: string,
    resolution: string,
    decision: "RELEASE" | "REFUND",
  ): Promise<DisputeRow | undefined> {
    const [row] = await executor.query<DisputeRow>(
      `UPDATE resale_disputes SET status='RESOLVED',decision=$5,resolution=$3,resolved_by=$4::uuid,version=version+1,updated_at=now()
       WHERE id=$1::uuid AND status='OPEN' AND version=$2 RETURNING ${disputeColumns}`,
      [dispute.id, dispute.version, resolution, adminId, decision],
    );
    return row;
  }
  async listDisputes(
    executor: SqlExecutor,
    status: string | undefined,
    cursor: string | undefined,
    limit: number,
    organizerId: string | undefined,
  ): Promise<DisputeRow[]> {
    return executor.query<DisputeRow>(
      `SELECT ${disputeColumns} FROM resale_disputes d
       WHERE ($1::text IS NULL OR status=$1) AND ($2::uuid IS NULL OR id>$2::uuid)
       AND ($4::uuid IS NULL OR EXISTS (SELECT 1 FROM resale_orders o WHERE o.id=d.resale_order_id AND o.organizer_id=$4::uuid))
       ORDER BY id LIMIT $3`,
      [status ?? null, cursor ?? null, limit, organizerId ?? null],
    );
  }
  async orderOrganizer(executor: SqlExecutor, orderId: string): Promise<string | null | undefined> {
    const [row] = await executor.query<{ organizer_id: string | null }>(
      "SELECT organizer_id FROM resale_orders WHERE id=$1::uuid",
      [orderId],
    );
    return row ? row.organizer_id : undefined;
  }

  /** Đơn còn escrow HELD của một sự kiện (để hoàn tiền khi sự kiện bị hủy). */
  async heldOrdersOfEvent(executor: SqlExecutor, eventId: string): Promise<string[]> {
    return (
      await executor.query<{ id: string }>(
        `SELECT o.id FROM resale_orders o JOIN escrow_holds e ON e.resale_order_id=o.id
         WHERE o.event_id=$1::uuid AND e.status='HELD' AND o.status IN ('PAID','COMPLETED') ORDER BY o.id`,
        [eventId],
      )
    ).map((row) => row.id);
  }

  async isCancelled(executor: SqlExecutor, eventId: string): Promise<boolean> {
    const [row] = await executor.query<{ cancelled: boolean }>(
      "SELECT cancelled FROM resale_events WHERE id=$1::uuid",
      [eventId],
    );
    return row?.cancelled === true;
  }
}
