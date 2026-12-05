import { randomUUID } from "node:crypto";
import { newMessage, parseMessage } from "@ticketing/event-contracts";
import { ResaleOrderService } from "../../src/modules/orders/resale-order.service";
import { listingStack } from "../support/listing-stack";
import { sale, Stack } from "../support/purchase-stack";

describe("S-405 resale refund requests and completion", () => {
  let stack: Stack;
  beforeAll(async () => {
    stack = await listingStack();
  });
  afterAll(async () => {
    await stack?.close();
  });

  const requests = (current: Awaited<ReturnType<typeof sale>>, orderId: string) =>
    current
      .outbox("ResaleRefundRequested", current.listing.id)
      .then((rows) =>
        rows.filter(
          (row) => (row.payload.data as { resale_order_id: string }).resale_order_id === orderId,
        ),
      );
  const completed = (orderId: string, paymentId: string, overrides: Record<string, unknown> = {}) =>
    newMessage("ResaleRefundCompleted", {
      refund_id: randomUUID(),
      payment_id: paymentId,
      resale_order_id: orderId,
      amount_vnd: 120,
      ...overrides,
    });

  async function lateOrder() {
    const current = await sale(stack);
    const order = await current.order();
    await current.sql("UPDATE resale_orders SET expires_at=now()-interval '1 second' WHERE id=$1", [
      order.id,
    ]);
    await stack.resale.app.get(ResaleOrderService).expireDue();
    const payment = current.succeeded(order.id);
    return { current, order, payment };
  }

  it("emits exactly one ResaleRefundRequested for a late payment in the same transaction as REFUND_REQUIRED", async () => {
    const { current, order, payment } = await lateOrder();
    expect(await current.pay(payment)).toBe("processed");
    expect(await current.pay(payment)).toBe("duplicate");
    expect(await current.pay({ ...payment, message_id: randomUUID() })).toBe("processed");
    expect(await current.orderRow(order.id)).toMatchObject({ status: "REFUND_REQUIRED" });
    const sent = await requests(current, order.id);
    expect(sent).toHaveLength(1);
    expect(parseMessage(sent[0].payload)).toMatchObject({
      type: "ResaleRefundRequested",
      trace_id: "s405-payment-trace",
      data: {
        resale_order_id: order.id,
        listing_id: current.listing.id,
        payment_id: payment.data.payment_id,
        amount_vnd: 120,
        reason: "LATE_PAYMENT",
      },
    });
    expect(
      await current.sql("SELECT status,reason FROM resale_refunds WHERE payment_id=$1", [
        payment.data.payment_id,
      ]),
    ).toEqual([{ status: "REQUESTED", reason: "LATE_PAYMENT" }]);
  });

  it("requests LISTING_UNAVAILABLE when the listing was withdrawn while the order awaited payment", async () => {
    const current = await sale(stack);
    const order = await current.order();
    await stack.deliver(
      newMessage(
        "TicketRevoked",
        { ticket_id: current.listing.ticket_id, reason: "EVENT_CANCELLED" },
        { version: 1, tenant_id: current.seller.order.tenant_id },
      ),
    );
    const payment = current.succeeded(order.id);
    expect(await current.pay(payment)).toBe("processed");
    const sent = await requests(current, order.id);
    expect(sent).toHaveLength(1);
    expect(parseMessage(sent[0].payload)).toMatchObject({
      data: { reason: "LISTING_UNAVAILABLE" },
    });
  });

  it("refunds a second payment separately and leaves the first payment's escrow held", async () => {
    const current = await sale(stack);
    const order = await current.order();
    const first = current.succeeded(order.id);
    expect(await current.pay(first)).toBe("processed");
    const second = current.succeeded(order.id);
    expect(await current.pay(second)).toBe("processed");
    expect(await current.pay({ ...second, message_id: randomUUID() })).toBe("processed");
    const sent = await requests(current, order.id);
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.data).toMatchObject({ payment_id: second.data.payment_id });
    expect(await current.orderRow(order.id)).toMatchObject({
      status: "PAID",
      payment_id: first.data.payment_id,
    });
    expect(
      await current.sql("SELECT status FROM escrow_holds WHERE resale_order_id=$1", [order.id]),
    ).toEqual([{ status: "HELD" }]);
  });

  it("closes the order and refunds nothing twice when Payment reports completion", async () => {
    const { current, order, payment } = await lateOrder();
    await current.pay(payment);
    const done = completed(order.id, payment.data.payment_id);
    expect(await stack.deliver(done, "payment.events")).toBe("processed");
    expect(await stack.deliver(done, "payment.events")).toBe("duplicate");
    expect(await stack.deliver({ ...done, message_id: randomUUID() }, "payment.events")).toBe(
      "processed",
    );
    expect((await current.orderRow(order.id)).status).toBe("REFUNDED");
    expect(
      await current.sql("SELECT status,refund_id FROM resale_refunds WHERE payment_id=$1", [
        payment.data.payment_id,
      ]),
    ).toEqual([{ status: "COMPLETED", refund_id: done.data.refund_id }]);
  });

  it("only closes the extra refund, not the paid order, when a duplicate payment is refunded", async () => {
    const current = await sale(stack);
    const order = await current.order();
    await current.pay(current.succeeded(order.id));
    const second = current.succeeded(order.id);
    await current.pay(second);
    expect(await stack.deliver(completed(order.id, second.data.payment_id), "payment.events")).toBe(
      "processed",
    );
    expect((await current.orderRow(order.id)).status).toBe("PAID");
    expect(
      await current.sql("SELECT status FROM escrow_holds WHERE resale_order_id=$1", [order.id]),
    ).toEqual([{ status: "HELD" }]);
  });

  it("dead-letters completions that do not match a requested refund", async () => {
    const { current, order, payment } = await lateOrder();
    await current.pay(payment);
    for (const message of [
      completed(order.id, randomUUID()),
      completed(order.id, payment.data.payment_id, { amount_vnd: 119 }),
      completed(randomUUID(), payment.data.payment_id),
    ])
      expect(await stack.deliver(message, "payment.events")).toBe("dead-lettered");
    expect((await current.orderRow(order.id)).status).toBe("REFUND_REQUIRED");
  });

  it("rolls back REFUND_REQUIRED and the refund row when the request cannot be written to the Outbox", async () => {
    const { current, order, payment } = await lateOrder();
    await stack.resale.admin.query(
      "ALTER TABLE outbox_events ADD CONSTRAINT synthetic_refund_failure CHECK (event_type <> 'ResaleRefundRequested') NOT VALID",
    );
    try {
      expect(await current.pay(payment)).toBe("dead-lettered");
    } finally {
      await stack.resale.admin.query(
        "ALTER TABLE outbox_events DROP CONSTRAINT synthetic_refund_failure",
      );
    }
    expect((await current.orderRow(order.id)).status).toBe("EXPIRED");
    expect(
      await current.sql("SELECT 1 FROM resale_refunds WHERE resale_order_id=$1", [order.id]),
    ).toHaveLength(0);
    expect(await current.pay({ ...payment, message_id: randomUUID() })).toBe("processed");
    expect(await requests(current, order.id)).toHaveLength(1);
  });
});
