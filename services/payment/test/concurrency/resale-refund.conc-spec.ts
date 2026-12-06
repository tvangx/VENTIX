import { randomUUID } from "node:crypto";
import { newMessage, Topics } from "@ticketing/event-contracts";
import { InboxProcessor } from "@ticketing/outbox-inbox";
import { fixture, Fixture } from "../support/payment";
import { refundHandler } from "../../src/modules/refunds/refund.handler";
import { RefundWorker } from "../../src/modules/refunds/refund-worker";

describe("S-405 concurrent resale refund requests", () => {
  let f: Fixture;
  beforeAll(async () => {
    f = await fixture({ REFUND_RATE_PER_SEC: 1000000 });
  });
  afterAll(async () => {
    await f?.close();
  });
  it("50 duplicate requests with distinct message ids create one refund and one ResaleRefundCompleted", async () => {
    const s = await f.seedResale();
    await f.postResale(s.user, s.order);
    await f.worker.tick();
    const payment = await f.row(s.order);
    const inbox = new InboxProcessor({
      db: f.repo.db,
      consumerName: "conc-resale-refunds",
      handler: refundHandler,
      maxAttempts: 1,
      deadLetter: async (letter) => {
        throw new Error(letter.error);
      },
    });
    const request = newMessage("ResaleRefundRequested", {
      resale_order_id: s.order,
      listing_id: randomUUID(),
      payment_id: payment.id,
      amount_vnd: 125000,
      reason: "LATE_PAYMENT" as const,
    });
    const outcomes = await Promise.all(
      Array.from({ length: 50 }, () =>
        inbox.process(f.record({ ...request, message_id: randomUUID() }, Topics.RESALE_EVENTS)),
      ),
    );
    expect(outcomes.every((outcome) => outcome === "processed")).toBe(true);
    expect(
      (await f.repo.pool.query("SELECT 1 FROM refunds WHERE payment_id=$1", [payment.id])).rowCount,
    ).toBe(1);
    await Promise.all([f.app.get(RefundWorker).tick(), f.app.get(RefundWorker).tick()]);
    await f.app.get(RefundWorker).tick();
    expect(
      (
        await f.repo.pool.query(
          "SELECT 1 FROM outbox_events WHERE message_key=$1 AND event_type='ResaleRefundCompleted'",
          [s.order],
        )
      ).rowCount,
    ).toBe(1);
  });
});
