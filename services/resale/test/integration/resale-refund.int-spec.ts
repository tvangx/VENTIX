import { randomUUID } from "node:crypto";
import request from "supertest";
import { newMessage, parseMessage } from "@ticketing/event-contracts";
import { EscrowService } from "../../src/modules/escrow/escrow.service";
import { ResaleOrderService } from "../../src/modules/orders/resale-order.service";
import { listingStack } from "../support/listing-stack";
import { sale, settle, Stack } from "../support/purchase-stack";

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

  describe("TRANSFER_FAILED", () => {
    const failedMessage = (
      current: Awaited<ReturnType<typeof sale>>,
      orderId: string,
      overrides: Record<string, unknown> = {},
    ) =>
      newMessage(
        "TicketTransferFailed",
        {
          resale_order_id: orderId,
          listing_id: current.listing.id,
          ticket_id: current.listing.ticket_id,
          reason: "TICKET_NOT_TRANSFERABLE" as const,
          ...overrides,
        },
        { trace_id: "s405-transfer-failed-trace", tenant_id: current.seller.order.tenant_id },
      );
    async function paidOrder() {
      const current = await sale(stack);
      const order = await current.order();
      const payment = current.succeeded(order.id);
      expect(await current.pay(payment)).toBe("processed");
      return { current, order, payment };
    }

    it("turns a paid order into a TRANSFER_FAILED refund once, keeps the escrow held, then closes it on completion", async () => {
      const { current, order, payment } = await paidOrder();
      const failure = failedMessage(current, order.id);
      expect(await stack.deliver(failure)).toBe("processed");
      expect(await stack.deliver(failure)).toBe("duplicate");
      expect(await stack.deliver({ ...failure, message_id: randomUUID() })).toBe("processed");
      expect(await current.orderRow(order.id)).toMatchObject({
        status: "REFUND_REQUIRED",
        failure_code: "TRANSFER_FAILED",
        payment_id: payment.data.payment_id,
      });
      expect(await current.listingStatus()).toBe("CANCELLED");
      const sent = await requests(current, order.id);
      expect(sent).toHaveLength(1);
      expect(parseMessage(sent[0].payload)).toMatchObject({
        trace_id: "s405-transfer-failed-trace",
        data: { payment_id: payment.data.payment_id, amount_vnd: 120, reason: "TRANSFER_FAILED" },
      });
      // Escrow vẫn giữ và không bao giờ giải ngân dù sự kiện đã kết thúc.
      await current.sql(
        "INSERT INTO resale_events (id,end_at,event_version) VALUES ($1,now()-interval '72 hours',1) ON CONFLICT (id) DO NOTHING",
        [current.listing.event_id],
      );
      await stack.resale.app.get(EscrowService).releaseDue();
      expect(
        await current.sql("SELECT status FROM escrow_holds WHERE resale_order_id=$1", [order.id]),
      ).toEqual([{ status: "HELD" }]);
      expect(
        await stack.deliver(completed(order.id, payment.data.payment_id), "payment.events"),
      ).toBe("processed");
      expect((await current.orderRow(order.id)).status).toBe("REFUNDED");
      expect(
        await current.sql("SELECT status FROM escrow_holds WHERE resale_order_id=$1", [order.id]),
      ).toEqual([{ status: "REFUNDED" }]);
    });

    it("dead-letters failures that contradict the order and refuses disputes on a refunding order", async () => {
      const { current, order } = await paidOrder();
      for (const message of [
        failedMessage(current, randomUUID()),
        failedMessage(current, order.id, { listing_id: randomUUID() }),
        failedMessage(current, order.id, { ticket_id: randomUUID() }),
      ])
        expect(await stack.deliver(message)).toBe("dead-lettered");
      expect((await current.orderRow(order.id)).status).toBe("PAID");

      const other = await sale(stack);
      const done = await settle(stack, other);
      // Đơn đã COMPLETED (vé đã sang người mua) mà Ticket báo thất bại: mâu thuẫn, không đụng tiền.
      expect(await stack.deliver(failedMessage(other, done.order.id))).toBe("dead-lettered");
      expect((await done.escrow()).status).toBe("HELD");
      expect(await other.orderRow(done.order.id)).toMatchObject({ status: "COMPLETED" });

      await stack.deliver(failedMessage(current, order.id));
      await request(stack.resale.app.getHttpServer())
        .post(`/v1/resale-orders/${order.id}/disputes`)
        .auth(current.buyerToken, { type: "bearer" })
        .set("Idempotency-Key", randomUUID())
        .send({ reason: "x" })
        .expect(409);
    });

    it("rolls back the order change when the refund request cannot reach the Outbox", async () => {
      const { current, order } = await paidOrder();
      await stack.resale.admin.query(
        "ALTER TABLE outbox_events ADD CONSTRAINT synthetic_tf_failure CHECK (event_type <> 'ResaleRefundRequested') NOT VALID",
      );
      try {
        expect(await stack.deliver(failedMessage(current, order.id))).toBe("dead-lettered");
      } finally {
        await stack.resale.admin.query(
          "ALTER TABLE outbox_events DROP CONSTRAINT synthetic_tf_failure",
        );
      }
      expect((await current.orderRow(order.id)).status).toBe("PAID");
      expect(await current.listingStatus()).toBe("SOLD");
      expect(await stack.deliver({ ...failedMessage(current, order.id) })).toBe("processed");
      expect((await current.orderRow(order.id)).status).toBe("REFUND_REQUIRED");
    });
  });
});
