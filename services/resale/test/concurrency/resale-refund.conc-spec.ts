import { randomUUID } from "node:crypto";
import { ResaleOrderService } from "../../src/modules/orders/resale-order.service";
import { listingStack } from "../support/listing-stack";
import { sale } from "../support/purchase-stack";

describe("S-405 concurrent resale refund requests", () => {
  it("50 deliveries of one late payment produce one refund request", async () => {
    const stack = await listingStack();
    try {
      const current = await sale(stack);
      const order = await current.order();
      await current.sql(
        "UPDATE resale_orders SET expires_at=now()-interval '1 second' WHERE id=$1",
        [order.id],
      );
      await stack.resale.app.get(ResaleOrderService).expireDue();
      const payment = current.succeeded(order.id);
      const outcomes = await Promise.all(
        Array.from({ length: 50 }, () => current.pay({ ...payment, message_id: randomUUID() })),
      );
      expect(outcomes.every((outcome) => outcome === "processed")).toBe(true);
      expect(
        await current.sql("SELECT 1 FROM resale_refunds WHERE payment_id=$1", [
          payment.data.payment_id,
        ]),
      ).toHaveLength(1);
      const sent = (await current.outbox("ResaleRefundRequested")).filter(
        (row) => (row.payload.data as { resale_order_id: string }).resale_order_id === order.id,
      );
      expect(sent).toHaveLength(1);
    } finally {
      await stack.close();
    }
  });

  it("50 different payments for one paid order each get exactly one refund request", async () => {
    const stack = await listingStack();
    try {
      const current = await sale(stack);
      const order = await current.order();
      await current.pay(current.succeeded(order.id));
      const extras = Array.from({ length: 50 }, () => current.succeeded(order.id));
      const outcomes = await Promise.all(
        extras.flatMap((message) => [
          current.pay(message),
          current.pay({ ...message, message_id: randomUUID() }),
        ]),
      );
      expect(outcomes.every((outcome) => outcome === "processed" || outcome === "duplicate")).toBe(
        true,
      );
      expect(
        await current.sql("SELECT 1 FROM resale_refunds WHERE resale_order_id=$1", [order.id]),
      ).toHaveLength(50);
      expect(
        await current.sql("SELECT 1 FROM escrow_holds WHERE resale_order_id=$1", [order.id]),
      ).toHaveLength(1);
      expect(await current.orderRow(order.id)).toMatchObject({ status: "PAID" });
    } finally {
      await stack.close();
    }
  });
});
