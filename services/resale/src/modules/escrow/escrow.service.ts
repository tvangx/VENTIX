import { Inject, Injectable } from "@nestjs/common";
import { AuthUser } from "@ticketing/auth-guard";
import { ProblemException, requestContext } from "@ticketing/common";
import { newMessage } from "@ticketing/event-contracts";
import { OutboxService, SqlExecutor } from "@ticketing/outbox-inbox";
import { z } from "zod";
import { ENV } from "../../app.tokens";
import { Env } from "../../config/env.schema";
import { ListingRepository } from "../listings/listing.repository";
import { ResaleOrderRepository } from "../orders/resale-order.repository";
import { DisputePage, DisputeQuery, DisputeRow, DisputeView } from "./escrow.dto";
import { EscrowRepository } from "./escrow.repository";

const toView = ({ request_key: _key, ...view }: DisputeRow): DisputeView => view;

@Injectable()
export class EscrowService {
  private readonly outbox = new OutboxService();
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly listings: ListingRepository,
    private readonly orders: ResaleOrderRepository,
    private readonly escrow: EscrowRepository,
  ) {}

  private key(value: string): string {
    if (!z.string().uuid().safeParse(value).success)
      throw new ProblemException(
        "IDEMPOTENCY_KEY_REQUIRED",
        400,
        "A UUID Idempotency-Key is required",
      );
    return value.toLowerCase();
  }
  private trace(): string {
    const context = requestContext.get();
    return context?.traceId ?? context?.requestId ?? "resale-escrow";
  }
  private async audit(
    executor: SqlExecutor,
    actor: string | null,
    action: string,
    resourceType: string,
    resourceId: string,
    state: Record<string, unknown>,
    tenant: string | null,
  ): Promise<void> {
    await this.outbox.add(
      executor,
      newMessage(
        "AuditRecorded",
        {
          actor_id: actor,
          action,
          resource_type: resourceType,
          resource_id: resourceId,
          after_state: state,
        },
        { trace_id: this.trace(), tenant_id: tenant ?? undefined },
      ),
      resourceId,
    );
  }

  /**
   * Job giải ngân (ADR-0017): buyer check-in hoặc 24 giờ sau khi sự kiện kết thúc, khiếu nại mở chặn.
   * Ghi trạng thái RELEASED + audit cùng transaction; chi trả thực tế thuộc adapter/finance (chưa có hợp đồng).
   */
  async releaseDue(limit = 100): Promise<number> {
    return this.listings.db.transaction(async (executor) => {
      const released = await this.escrow.releaseDue(
        executor,
        limit,
        this.env.RESALE_ESCROW_RELEASE_DELAY_HOURS,
      );
      for (const item of released)
        await this.audit(
          executor,
          null,
          "RESALE_ESCROW_RELEASED",
          "escrow_hold",
          item.id,
          {
            resale_order_id: item.resale_order_id,
            payment_id: item.payment_id,
            amount_vnd: Number(item.amount_vnd),
            reason: item.release_reason,
          },
          item.organizer_id,
        );
      return released.length;
    });
  }

  async openDispute(
    user: AuthUser,
    orderId: string,
    key: string,
    reason: string,
  ): Promise<DisputeView> {
    const requestKey = this.key(key);
    const id = orderId.toLowerCase();
    return this.listings.db.transaction(async (executor) => {
      const order = await this.orders.visibleTo(executor, id, user.userId);
      if (!order) throw new ProblemException("RESALE_ORDER_NOT_FOUND", 404, "Order is unavailable");
      await this.listings.lockTicket(executor, order.ticket_id);
      const existing = await this.escrow.disputeByRequest(executor, user.userId, requestKey);
      if (existing) {
        if (existing.resale_order_id !== order.id || existing.reason !== reason)
          throw new ProblemException(
            "IDEMPOTENCY_KEY_REUSED",
            409,
            "Request key was used with different input",
          );
        return toView(existing);
      }
      const hold = await this.escrow.lockEscrow(executor, order.id);
      // Đơn đang hoàn tiền (REFUND_REQUIRED/REFUNDED) không còn là đối tượng khiếu nại.
      if (!hold || hold.status !== "HELD" || !["PAID", "COMPLETED"].includes(order.status))
        throw new ProblemException("ESCROW_NOT_HELD", 409, "No held escrow for this order");
      if (hold.disputed)
        throw new ProblemException("DISPUTE_ALREADY_OPEN", 409, "A dispute is already open");
      if (!(await this.escrow.setDisputed(executor, hold.id, hold.version, true)))
        throw new ProblemException("ESCROW_STATE_CONFLICT", 409, "Escrow changed");
      const dispute = await this.escrow.openDispute(
        executor,
        order.id,
        user.userId,
        requestKey,
        reason,
      );
      await this.audit(
        executor,
        user.userId,
        "RESALE_DISPUTE_OPENED",
        "resale_dispute",
        dispute.id,
        { resale_order_id: order.id },
        order.organizer_id,
      );
      return toView(dispute);
    });
  }

  async list(user: AuthUser, query: DisputeQuery): Promise<DisputePage> {
    const rows = await this.listings.db.transaction((executor) =>
      this.escrow.listDisputes(
        executor,
        query.status,
        query.cursor,
        query.limit + 1,
        user.organizerId,
      ),
    );
    const items = rows.slice(0, query.limit).map(toView);
    return { items, next_cursor: rows.length > query.limit ? items[items.length - 1].id : null };
  }

  /** Admin cho giải ngân. "Giữ" là để khiếu nại ở trạng thái OPEN (chặn giải ngân). */
  async resolve(user: AuthUser, disputeId: string, resolution: string): Promise<DisputeView> {
    return this.listings.db.transaction(async (executor) => {
      const first = await this.escrow.lockDispute(executor, disputeId.toLowerCase());
      const notFound = new ProblemException("DISPUTE_NOT_FOUND", 404, "Dispute is unavailable");
      if (!first) throw notFound;
      const peek = await this.orders.peek(executor, first.resale_order_id);
      if (!peek) throw notFound;
      await this.listings.lockTicket(executor, peek.ticket_id);
      const dispute = await this.escrow.lockDispute(executor, first.id);
      const organizer = await this.escrow.orderOrganizer(executor, first.resale_order_id);
      if (!dispute || (user.organizerId && organizer !== user.organizerId)) throw notFound;
      if (dispute.status !== "OPEN") {
        if (dispute.resolution === resolution) return toView(dispute);
        throw new ProblemException("DISPUTE_NOT_OPEN", 409, "Dispute was already resolved");
      }
      const order = await this.orders.lock(executor, dispute.resale_order_id);
      const hold = await this.escrow.lockEscrow(executor, dispute.resale_order_id);
      const resolved = await this.escrow.resolveDispute(executor, dispute, user.userId, resolution);
      if (!resolved || !order || !hold)
        throw new ProblemException("DISPUTE_STATE_CONFLICT", 409, "Dispute changed");
      if (hold.status === "HELD") {
        const ok =
          order.status === "COMPLETED"
            ? await this.escrow.adminRelease(executor, hold.id, hold.version)
            : await this.escrow.setDisputed(executor, hold.id, hold.version, false);
        if (!ok) throw new ProblemException("ESCROW_STATE_CONFLICT", 409, "Escrow changed");
      }
      await this.audit(
        executor,
        user.userId,
        "RESALE_DISPUTE_RESOLVED",
        "resale_dispute",
        dispute.id,
        { resale_order_id: order.id, decision: "RELEASE", released: order.status === "COMPLETED" },
        order.organizer_id,
      );
      return toView(resolved);
    });
  }
}
