import { Injectable } from "@nestjs/common";
import { SqlExecutor } from "@ticketing/outbox-inbox";
import { uuidv7 } from "uuidv7";
import { ResaleOrderRow } from "./resale-order.dto";

const columns =
  "id,listing_id,ticket_id,seller_id,buyer_id,event_id,organizer_id,amount_vnd::text,status,request_key,fingerprint,payment_id,failure_code,expires_at,version";

export interface PurchasableListing {
  id: string;
  ticket_id: string;
  seller_id: string;
  event_id: string;
  organizer_id: string | null;
  ask_price_vnd: string;
  status: string;
  version: number;
}

@Injectable()
export class ResaleOrderRepository {
  async listingTicket(executor: SqlExecutor, listingId: string): Promise<string | undefined> {
    const [row] = await executor.query<{ ticket_id: string }>(
      "SELECT ticket_id FROM listings WHERE id=$1::uuid",
      [listingId],
    );
    return row?.ticket_id;
  }
  async lockListing(
    executor: SqlExecutor,
    listingId: string,
  ): Promise<PurchasableListing | undefined> {
    const [row] = await executor.query<PurchasableListing>(
      "SELECT id,ticket_id,seller_id,event_id,organizer_id,ask_price_vnd::text,status,version FROM listings WHERE id=$1::uuid FOR UPDATE",
      [listingId],
    );
    return row;
  }
  async invalidated(executor: SqlExecutor, ticketId: string): Promise<boolean> {
    return (
      (
        await executor.query("SELECT id FROM resale_ticket_invalidations WHERE id=$1::uuid", [
          ticketId,
        ])
      ).length > 0
    );
  }
  async liveOrder(executor: SqlExecutor, listingId: string): Promise<boolean> {
    return (
      (
        await executor.query(
          "SELECT id FROM resale_orders WHERE listing_id=$1::uuid AND status IN ('AWAITING_PAYMENT','PAID','COMPLETED') LIMIT 1",
          [listingId],
        )
      ).length > 0
    );
  }
  async byRequest(
    executor: SqlExecutor,
    buyerId: string,
    requestKey: string,
  ): Promise<ResaleOrderRow | undefined> {
    const [row] = await executor.query<ResaleOrderRow>(
      `SELECT ${columns} FROM resale_orders WHERE buyer_id=$1::uuid AND request_key=$2::uuid FOR UPDATE`,
      [buyerId, requestKey],
    );
    return row;
  }
  async insert(
    executor: SqlExecutor,
    input: {
      listing: PurchasableListing;
      buyerId: string;
      requestKey: string;
      fingerprint: string;
      ttlSeconds: number;
    },
  ): Promise<ResaleOrderRow> {
    const [row] = await executor.query<ResaleOrderRow>(
      `INSERT INTO resale_orders (id,listing_id,ticket_id,seller_id,buyer_id,event_id,organizer_id,amount_vnd,status,request_key,fingerprint,expires_at)
       VALUES ($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,$8::bigint,'AWAITING_PAYMENT',$9::uuid,$10,now()+make_interval(secs=>$11::double precision))
       RETURNING ${columns}`,
      [
        uuidv7(),
        input.listing.id,
        input.listing.ticket_id,
        input.listing.seller_id,
        input.buyerId,
        input.listing.event_id,
        input.listing.organizer_id,
        input.listing.ask_price_vnd,
        input.requestKey,
        input.fingerprint,
        input.ttlSeconds,
      ],
    );
    return row;
  }
  async peek(executor: SqlExecutor, id: string): Promise<{ ticket_id: string } | undefined> {
    const [row] = await executor.query<{ ticket_id: string }>(
      "SELECT ticket_id FROM resale_orders WHERE id=$1::uuid",
      [id],
    );
    return row;
  }
  async lock(executor: SqlExecutor, id: string): Promise<ResaleOrderRow | undefined> {
    const [row] = await executor.query<ResaleOrderRow>(
      `SELECT ${columns} FROM resale_orders WHERE id=$1::uuid FOR UPDATE`,
      [id],
    );
    return row;
  }
  async visibleTo(
    executor: SqlExecutor,
    id: string,
    userId: string,
  ): Promise<ResaleOrderRow | undefined> {
    const [row] = await executor.query<ResaleOrderRow>(
      `SELECT ${columns} FROM resale_orders WHERE id=$1::uuid AND (buyer_id=$2::uuid OR seller_id=$2::uuid)`,
      [id, userId],
    );
    return row;
  }
  /** Chuyển trạng thái có điều kiện; trả false nếu đơn đã đổi (version/status không còn khớp). */
  async transition(
    executor: SqlExecutor,
    order: ResaleOrderRow,
    to: "PAID" | "COMPLETED" | "EXPIRED" | "REFUND_REQUIRED" | "REFUNDED",
    changes: { payment_id?: string; failure_code?: string } = {},
  ): Promise<boolean> {
    const rows = await executor.query(
      `UPDATE resale_orders SET status=$3,payment_id=COALESCE($4::uuid,payment_id),failure_code=COALESCE($5,failure_code),version=version+1,updated_at=now()
       WHERE id=$1::uuid AND status=$2 AND version=$6 RETURNING id`,
      [
        order.id,
        order.status,
        to,
        changes.payment_id ?? null,
        changes.failure_code ?? null,
        order.version,
      ],
    );
    return rows.length === 1;
  }
  async sell(executor: SqlExecutor, listing: PurchasableListing): Promise<boolean> {
    const rows = await executor.query(
      "UPDATE listings SET status='SOLD',version=version+1,updated_at=now() WHERE id=$1::uuid AND status='ACTIVE' AND version=$2 RETURNING id",
      [listing.id, listing.version],
    );
    return rows.length === 1;
  }
  async hold(executor: SqlExecutor, order: ResaleOrderRow, paymentId: string): Promise<string> {
    const [row] = await executor.query<{ id: string }>(
      `INSERT INTO escrow_holds (id,resale_order_id,listing_id,payment_id,seller_id,buyer_id,event_id,organizer_id,amount_vnd,status)
       VALUES ($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,$8::uuid,$9::bigint,'HELD') RETURNING id`,
      [
        uuidv7(),
        order.id,
        order.listing_id,
        paymentId,
        order.seller_id,
        order.buyer_id,
        order.event_id,
        order.organizer_id,
        order.amount_vnd,
      ],
    );
    return row.id;
  }
  /** Đơn quá hạn chưa thanh toán. SKIP LOCKED để nhiều replica/handler thanh toán không chờ nhau. */
  async expireDue(executor: SqlExecutor, limit: number): Promise<string[]> {
    const rows = await executor.query<{ id: string }>(
      `UPDATE resale_orders SET status='EXPIRED',version=version+1,updated_at=now()
       WHERE id IN (SELECT id FROM resale_orders WHERE status='AWAITING_PAYMENT' AND expires_at<=now() ORDER BY expires_at LIMIT $1 FOR UPDATE SKIP LOCKED)
       AND status='AWAITING_PAYMENT' RETURNING id`,
      [limit],
    );
    return rows.map((row) => row.id);
  }
  /** Một yêu cầu hoàn tiền cho mỗi payment_id; trả undefined nếu đã có (replay/trùng). */
  async insertRefund(
    executor: SqlExecutor,
    order: ResaleOrderRow,
    paymentId: string,
    reason: string,
  ): Promise<string | undefined> {
    const [row] = await executor.query<{ id: string }>(
      `INSERT INTO resale_refunds (id,resale_order_id,listing_id,payment_id,amount_vnd,reason,status)
       VALUES ($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::bigint,$6,'REQUESTED') ON CONFLICT (payment_id) DO NOTHING RETURNING id`,
      [uuidv7(), order.id, order.listing_id, paymentId, order.amount_vnd, reason],
    );
    return row?.id;
  }
  async lockRefund(
    executor: SqlExecutor,
    paymentId: string,
  ): Promise<
    | { id: string; resale_order_id: string; amount_vnd: string; status: string; version: number }
    | undefined
  > {
    const [row] = await executor.query<{
      id: string;
      resale_order_id: string;
      amount_vnd: string;
      status: string;
      version: number;
    }>(
      "SELECT id,resale_order_id,amount_vnd::text,status,version FROM resale_refunds WHERE payment_id=$1::uuid FOR UPDATE",
      [paymentId],
    );
    return row;
  }
  async completeRefund(
    executor: SqlExecutor,
    id: string,
    version: number,
    refundId: string,
  ): Promise<boolean> {
    const rows = await executor.query(
      "UPDATE resale_refunds SET status='COMPLETED',refund_id=$3::uuid,version=version+1,updated_at=now() WHERE id=$1::uuid AND status='REQUESTED' AND version=$2 RETURNING id",
      [id, version, refundId],
    );
    return rows.length === 1;
  }
  async refundEscrow(executor: SqlExecutor, orderId: string): Promise<void> {
    await executor.query(
      "UPDATE escrow_holds SET status='REFUNDED',version=version+1,updated_at=now() WHERE resale_order_id=$1::uuid AND status='HELD' RETURNING id",
      [orderId],
    );
  }
  async closeSoldListing(executor: SqlExecutor, listingId: string): Promise<void> {
    await executor.query(
      "UPDATE listings SET status='CANCELLED',version=version+1,updated_at=now() WHERE id=$1::uuid AND status='SOLD' RETURNING id",
      [listingId],
    );
  }
}
