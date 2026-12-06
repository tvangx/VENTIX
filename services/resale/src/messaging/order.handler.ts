import { Injectable } from "@nestjs/common";
import { newMessage } from "@ticketing/event-contracts";
import { OutboxService, ParsedMessage, PermanentError, SqlExecutor } from "@ticketing/outbox-inbox";
import { Counter } from "prom-client";
import { MetricsService } from "../metrics/metrics";
import { ListingRepository } from "../modules/listings/listing.repository";
import { EscrowRepository } from "../modules/escrow/escrow.repository";
import { RefundReason, RefundRequester } from "../modules/orders/refund-requester";
import { ResaleOrderRow } from "../modules/orders/resale-order.dto";
import { ResaleOrderRepository } from "../modules/orders/resale-order.repository";

type Paid = Extract<ParsedMessage, { type: "PaymentSucceeded" }>;
type Transferred = Extract<ParsedMessage, { type: "TicketTransferred" }>;
type Failed = Extract<ParsedMessage, { type: "TicketTransferFailed" }>;
type Refunded = Extract<ParsedMessage, { type: "ResaleRefundCompleted" }>;

/**
 * Hoàn tất đơn resale từ sự kiện thanh toán và chuyển quyền (S-405).
 * Mọi ghi DB và Outbox nằm trong transaction của Inbox consumer; khóa theo thứ tự vé → đơn → listing.
 */
@Injectable()
export class OrderHandler {
  private readonly outbox = new OutboxService();
  private readonly outcomes: Counter<"outcome">;
  constructor(
    private readonly listings: ListingRepository,
    private readonly orders: ResaleOrderRepository,
    private readonly escrow: EscrowRepository,
    private readonly refunds: RefundRequester,
    metrics: MetricsService,
  ) {
    this.outcomes = new Counter({
      name: "resale_order_events_total",
      help: "Resale order outcomes from payment and ticket events",
      labelNames: ["outcome"],
      registers: [metrics.registry],
    });
  }

  async handle(executor: SqlExecutor, message: ParsedMessage): Promise<void> {
    if (message.type === "PaymentSucceeded" && message.data.purpose === "RESALE")
      await this.paid(executor, message);
    else if (message.type === "TicketTransferred") await this.transferred(executor, message);
    else if (message.type === "TicketTransferFailed") await this.transferFailed(executor, message);
    else if (message.type === "ResaleRefundCompleted") await this.refunded(executor, message);
    else if (message.type === "TicketCheckedIn") {
      await this.listings.lockTicket(executor, message.data.ticket_id.toLowerCase());
      await this.escrow.markCheckedIn(
        executor,
        message.data.ticket_id.toLowerCase(),
        message.data.scanned_at,
      );
    } else if (message.type === "EventApproved" || message.type === "EventUpdated")
      await this.escrow.upsertEvent(
        executor,
        message.data.event_id,
        "end_at" in message.data ? message.data.end_at : null,
        message.data.event_version,
        false,
      );
    else if (message.type === "EventCancelled") await this.eventCancelled(executor, message);
    // PaymentFailed: đơn vẫn mở đến hạn để người mua thử lại, không đổi trạng thái.
  }

  private async lockedOrder(
    executor: SqlExecutor,
    orderId: string | undefined,
    tenantId: string | undefined,
  ): Promise<ResaleOrderRow> {
    if (!orderId) throw new PermanentError("RESALE_ORDER_REQUIRED");
    const peek = await this.orders.peek(executor, orderId);
    if (!peek) throw new PermanentError("RESALE_ORDER_UNKNOWN");
    await this.listings.lockTicket(executor, peek.ticket_id);
    const order = await this.orders.lock(executor, orderId);
    if (!order) throw new PermanentError("RESALE_ORDER_UNKNOWN");
    if (tenantId && order.organizer_id && tenantId !== order.organizer_id)
      throw new PermanentError("RESALE_TENANT_CONFLICT");
    return order;
  }

  /**
   * Sự kiện bị hủy: hoàn tiền mọi escrow còn giữ (EVENT_CANCELLED). Đơn đã giải ngân (RELEASED) không đụng tới.
   * Cờ hủy được ghi trước nên job giải ngân không nhận thêm escrow của sự kiện này.
   */
  private async eventCancelled(
    executor: SqlExecutor,
    message: Extract<ParsedMessage, { type: "EventCancelled" }>,
  ): Promise<void> {
    await this.escrow.upsertEvent(executor, message.data.event_id, null, 0, true);
    for (const orderId of await this.escrow.heldOrdersOfEvent(executor, message.data.event_id)) {
      const order = await this.lockedOrder(executor, orderId, message.tenant_id);
      const hold = await this.escrow.lockEscrow(executor, order.id);
      // Có thể đã đổi trong lúc chờ khóa (giải ngân, hoàn tiền khác): bỏ qua.
      if (!hold || hold.status !== "HELD" || !["PAID", "COMPLETED"].includes(order.status))
        continue;
      if (
        !(await this.orders.transition(executor, order, "REFUND_REQUIRED", {
          failure_code: "EVENT_CANCELLED",
        }))
      )
        throw new PermanentError("RESALE_STATE_CONFLICT");
      await this.requestRefund(executor, order, hold.payment_id, "EVENT_CANCELLED", message);
      this.outcomes.inc({ outcome: "event_cancelled" });
    }
  }

  private async paid(executor: SqlExecutor, message: Paid): Promise<void> {
    const sale = message.data;
    const order = await this.lockedOrder(executor, sale.resale_order_id, message.tenant_id);
    // Số tiền kiểm tra với đơn của mình, không tin payload.
    if (BigInt(sale.amount_vnd) !== BigInt(order.amount_vnd))
      throw new PermanentError("RESALE_AMOUNT_MISMATCH");
    if (order.payment_id) {
      if (order.payment_id === sale.payment_id) {
        this.outcomes.inc({ outcome: "duplicate" });
        return;
      }
      // Thanh toán thứ hai cho đơn đã có thanh toán: hoàn riêng khoản này, không đụng escrow của khoản đầu.
      await this.requestRefund(executor, order, sale.payment_id, "LISTING_UNAVAILABLE", message);
      return;
    }
    if (await this.escrow.isCancelled(executor, order.event_id)) {
      // Sự kiện đã hủy: không bán vé, hoàn tiền thanh toán này.
      if (order.status === "AWAITING_PAYMENT" || order.status === "EXPIRED") {
        await this.refundRequired(executor, order, sale.payment_id, "EVENT_CANCELLED", message);
        return;
      }
    }
    if (order.status === "EXPIRED") {
      await this.refundRequired(executor, order, sale.payment_id, "LATE_PAYMENT", message);
      return;
    }
    if (order.status !== "AWAITING_PAYMENT") throw new PermanentError("RESALE_ORDER_STATE");
    const listing = await this.orders.lockListing(executor, order.listing_id);
    if (
      !listing ||
      listing.status !== "ACTIVE" ||
      (await this.orders.invalidated(executor, order.ticket_id))
    ) {
      await this.refundRequired(executor, order, sale.payment_id, "LISTING_UNAVAILABLE", message);
      return;
    }
    if (
      !(await this.orders.transition(executor, order, "PAID", { payment_id: sale.payment_id })) ||
      !(await this.orders.sell(executor, listing))
    )
      throw new PermanentError("RESALE_STATE_CONFLICT");
    const escrowId = await this.orders.hold(executor, order, sale.payment_id);
    const tenant = order.organizer_id ?? message.tenant_id;
    await this.outbox.add(
      executor,
      newMessage(
        "ResaleCompleted",
        {
          resale_order_id: order.id,
          listing_id: order.listing_id,
          ticket_id: order.ticket_id,
          seller_id: order.seller_id,
          buyer_id: order.buyer_id,
          amount_vnd: Number(order.amount_vnd),
        },
        { trace_id: message.trace_id, tenant_id: tenant },
      ),
      order.listing_id,
    );
    await this.outbox.add(
      executor,
      newMessage(
        "AuditRecorded",
        {
          actor_id: null,
          action: "RESALE_ESCROW_HELD",
          resource_type: "escrow_hold",
          resource_id: escrowId,
          after_state: {
            resale_order_id: order.id,
            payment_id: sale.payment_id,
            amount_vnd: Number(order.amount_vnd),
            status: "HELD",
          },
        },
        { trace_id: message.trace_id, tenant_id: tenant },
      ),
      escrowId,
    );
    this.outcomes.inc({ outcome: "escrow_held" });
  }

  /**
   * Thanh toán đến nhưng đơn không còn bán được: không chuyển quyền, không hồi sinh đơn.
   * Ghi REFUND_REQUIRED và phát ResaleRefundRequested cùng transaction (ADR-0023).
   */
  private async refundRequired(
    executor: SqlExecutor,
    order: ResaleOrderRow,
    paymentId: string,
    code: "LATE_PAYMENT" | "LISTING_UNAVAILABLE" | "EVENT_CANCELLED",
    message: Paid,
  ): Promise<void> {
    if (
      !(await this.orders.transition(executor, order, "REFUND_REQUIRED", {
        payment_id: paymentId,
        failure_code: code,
      }))
    )
      throw new PermanentError("RESALE_STATE_CONFLICT");
    await this.requestRefund(executor, order, paymentId, code, message);
    this.outcomes.inc({ outcome: code.toLowerCase() });
  }

  private async requestRefund(
    executor: SqlExecutor,
    order: ResaleOrderRow,
    paymentId: string,
    reason: RefundReason,
    message: { trace_id?: string; tenant_id?: string },
  ): Promise<void> {
    const created = await this.refunds.request(executor, order, paymentId, reason, message);
    this.outcomes.inc({ outcome: created ? "refund_requested" : "refund_duplicate" });
  }

  /** Payment đã hoàn tiền: đóng yêu cầu; nếu là khoản của đơn thì đơn/escrow sang REFUNDED. */
  private async refunded(executor: SqlExecutor, message: Refunded): Promise<void> {
    const done = message.data;
    const order = await this.lockedOrder(executor, done.resale_order_id, message.tenant_id);
    const refund = await this.orders.lockRefund(executor, done.payment_id);
    if (
      !refund ||
      refund.resale_order_id !== order.id ||
      BigInt(refund.amount_vnd) !== BigInt(done.amount_vnd)
    )
      throw new PermanentError("RESALE_REFUND_MISMATCH");
    if (refund.status === "COMPLETED") return;
    if (!(await this.orders.completeRefund(executor, refund.id, refund.version, done.refund_id)))
      throw new PermanentError("RESALE_STATE_CONFLICT");
    if (order.payment_id === done.payment_id && order.status === "REFUND_REQUIRED") {
      if (!(await this.orders.transition(executor, order, "REFUNDED")))
        throw new PermanentError("RESALE_STATE_CONFLICT");
      await this.orders.refundEscrow(executor, order.id);
    }
    this.outcomes.inc({ outcome: "refunded" });
  }

  /**
   * Ticket báo không thể chuyển quyền: đơn đã PAID nhưng người mua sẽ không nhận vé. Không chuyển quyền nữa,
   * đặt đơn REFUND_REQUIRED và hoàn khoản thanh toán của đơn (ADR-0023). Escrow giữ HELD tới khi Payment hoàn xong.
   */
  private async transferFailed(executor: SqlExecutor, message: Failed): Promise<void> {
    const failure = message.data;
    const order = await this.lockedOrder(executor, failure.resale_order_id, message.tenant_id);
    if (order.listing_id !== failure.listing_id || order.ticket_id !== failure.ticket_id)
      throw new PermanentError("RESALE_TRANSFER_FAILURE_MISMATCH");
    if ((["REFUND_REQUIRED", "REFUNDED"] as string[]).includes(order.status)) return;
    // COMPLETED nghĩa là vé đã sang người mua: báo thất bại mâu thuẫn, cần người xử lý.
    if (order.status !== "PAID" || !order.payment_id)
      throw new PermanentError("RESALE_ORDER_STATE");
    if (
      !(await this.orders.transition(executor, order, "REFUND_REQUIRED", {
        failure_code: "TRANSFER_FAILED",
      }))
    )
      throw new PermanentError("RESALE_STATE_CONFLICT");
    // Listing đã SOLD nhưng vé không sang người mua: đóng listing để không hiển thị như đã bán.
    await this.orders.closeSoldListing(executor, order.listing_id);
    await this.requestRefund(executor, order, order.payment_id, "TRANSFER_FAILED", message);
    this.outcomes.inc({ outcome: "transfer_failed" });
  }

  private async transferred(executor: SqlExecutor, message: Transferred): Promise<void> {
    const sale = message.data;
    const order = await this.lockedOrder(executor, sale.resale_order_id, message.tenant_id);
    if (
      order.ticket_id !== sale.ticket_id ||
      order.seller_id !== sale.from_user_id ||
      order.buyer_id !== sale.to_user_id
    )
      throw new PermanentError("RESALE_TRANSFER_MISMATCH");
    if (order.status === "COMPLETED") return;
    if (order.status !== "PAID") throw new PermanentError("RESALE_ORDER_STATE");
    if (!(await this.orders.transition(executor, order, "COMPLETED")))
      throw new PermanentError("RESALE_STATE_CONFLICT");
    this.outcomes.inc({ outcome: "completed" });
  }
}
