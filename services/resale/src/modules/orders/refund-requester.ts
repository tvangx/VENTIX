import { Injectable } from "@nestjs/common";
import { newMessage, RESALE_REFUND_REASONS } from "@ticketing/event-contracts";
import { OutboxService, SqlExecutor } from "@ticketing/outbox-inbox";
import { ResaleOrderRow } from "./resale-order.dto";
import { ResaleOrderRepository } from "./resale-order.repository";

export type RefundReason = (typeof RESALE_REFUND_REASONS)[number];

/** Ghi yêu cầu hoàn tiền (unique theo payment_id) và phát ResaleRefundRequested cùng transaction. */
@Injectable()
export class RefundRequester {
  private readonly outbox = new OutboxService();
  constructor(private readonly orders: ResaleOrderRepository) {}

  /** Trả true nếu tạo mới; false nếu payment này đã có yêu cầu (replay/trùng). */
  async request(
    executor: SqlExecutor,
    order: ResaleOrderRow,
    paymentId: string,
    reason: RefundReason,
    context: { trace_id?: string; tenant_id?: string },
  ): Promise<boolean> {
    if (!(await this.orders.insertRefund(executor, order, paymentId, reason))) return false;
    await this.outbox.add(
      executor,
      newMessage(
        "ResaleRefundRequested",
        {
          resale_order_id: order.id,
          listing_id: order.listing_id,
          payment_id: paymentId,
          amount_vnd: Number(order.amount_vnd),
          reason,
        },
        { trace_id: context.trace_id, tenant_id: order.organizer_id ?? context.tenant_id },
      ),
      order.listing_id,
    );
    return true;
  }
}
