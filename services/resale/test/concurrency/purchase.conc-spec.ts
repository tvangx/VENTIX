import { randomUUID } from "node:crypto";
import { listingStack } from "../support/listing-stack";
import { sale } from "../support/purchase-stack";

describe("S-405 purchase races", () => {
  it("50 buyers race for one listing: exactly one order, one escrow after payment", async () => {
    const stack = await listingStack();
    try {
      const current = await sale(stack);
      const buyers = await Promise.all(
        Array.from({ length: 50 }, () => stack.ticket.token(randomUUID())),
      );
      const results = await Promise.all(
        buyers.map(async (token) => {
          const response = await current.purchase(randomUUID(), token);
          return {
            status: response.status,
            id: response.body.id as string | undefined,
            code: response.body.code,
          };
        }),
      );
      const wins = results.filter((result) => result.status === 200);
      expect(wins).toHaveLength(1);
      expect(
        results.filter((result) => result.status === 409 && result.code === "LISTING_RESERVED"),
      ).toHaveLength(49);
      expect(
        await current.sql("SELECT 1 FROM resale_orders WHERE listing_id=$1", [current.listing.id]),
      ).toHaveLength(1);
      const orderId = wins[0].id!;
      // 50 lần giao cùng một thanh toán (message_id khác nhau) chỉ giữ escrow một lần.
      const payment = current.succeeded(orderId);
      const outcomes = await Promise.all(
        Array.from({ length: 50 }, () => current.pay({ ...payment, message_id: randomUUID() })),
      );
      expect(outcomes.every((outcome) => outcome === "processed")).toBe(true);
      expect(
        await current.sql("SELECT 1 FROM escrow_holds WHERE resale_order_id=$1", [orderId]),
      ).toHaveLength(1);
      const completed = (await current.outbox("ResaleCompleted")).filter(
        (row) => (row.payload.data as { resale_order_id: string }).resale_order_id === orderId,
      );
      expect(completed).toHaveLength(1);
      expect(await current.listingStatus()).toBe("SOLD");
    } finally {
      await stack.close();
    }
  });

  it("same buyer retrying one Idempotency-Key 50 times creates one order", async () => {
    const stack = await listingStack();
    try {
      const current = await sale(stack);
      const key = randomUUID();
      const responses = await Promise.all(Array.from({ length: 50 }, () => current.purchase(key)));
      expect(responses.every((response) => response.status === 200)).toBe(true);
      expect(new Set(responses.map((response) => response.body.id)).size).toBe(1);
      expect(
        await current.sql("SELECT 1 FROM resale_orders WHERE listing_id=$1", [current.listing.id]),
      ).toHaveLength(1);
      expect(await current.outbox("ResaleOrderAwaitingPayment")).toHaveLength(1);
    } finally {
      await stack.close();
    }
  });

  it("seller cancellation racing a purchase leaves either a cancelled listing or a reserved one, never both", async () => {
    const stack = await listingStack();
    try {
      for (let round = 0; round < 8; round++) {
        const current = await sale(stack);
        const [cancel, buy] = await Promise.all([
          current.seller.cancel(current.listing.id),
          current.purchase(),
        ]);
        const cancelled = cancel.status === 200;
        const bought = buy.status === 200;
        expect(cancelled !== bought).toBe(true);
        expect(await current.listingStatus()).toBe(cancelled ? "CANCELLED" : "ACTIVE");
      }
    } finally {
      await stack.close();
    }
  });

  it("payment racing the expiry sweeper ends in exactly one consistent state", async () => {
    const stack = await listingStack();
    try {
      const { ResaleOrderService } = await import("../../src/modules/orders/resale-order.service");
      const service = stack.resale.app.get(ResaleOrderService);
      for (let round = 0; round < 8; round++) {
        const current = await sale(stack);
        const order = await current.order();
        await current.sql(
          "UPDATE resale_orders SET expires_at=now()-interval '1 second' WHERE id=$1",
          [order.id],
        );
        await Promise.all([current.pay(current.succeeded(order.id)), service.expireDue()]);
        const row = await current.orderRow(order.id);
        expect(["PAID", "REFUND_REQUIRED"]).toContain(row.status);
        const escrow = await current.sql("SELECT 1 FROM escrow_holds WHERE resale_order_id=$1", [
          order.id,
        ]);
        expect(escrow).toHaveLength(row.status === "PAID" ? 1 : 0);
        expect(await current.listingStatus()).toBe(row.status === "PAID" ? "SOLD" : "ACTIVE");
      }
    } finally {
      await stack.close();
    }
  });
});
