import { randomUUID } from "node:crypto";
import { newMessage, parseMessage, Topics } from "@ticketing/event-contracts";
import { DeadLetter, InboxProcessor } from "@ticketing/outbox-inbox";
import { fixture, Fixture } from "../support/payment";
import { refundHandler } from "../../src/modules/refunds/refund.handler";
import { RefundWorker } from "../../src/modules/refunds/refund-worker";

describe("S-405 resale refund requests are verified, idempotent and completed once", () => {
  let f: Fixture;
  let dead: DeadLetter[];
  let inbox: InboxProcessor;
  beforeAll(async () => {
    f = await fixture({ REFUND_RATE_PER_SEC: 1000000 });
    dead = [];
    inbox = new InboxProcessor({
      db: f.repo.db,
      consumerName: "test-resale-refunds",
      handler: refundHandler,
      maxAttempts: 1,
      deadLetter: async (letter) => {
        dead.push(letter);
      },
    });
  });
  afterAll(async () => {
    await f?.close();
  });
  const deliver = (message: unknown) => inbox.process(f.record(message, Topics.RESALE_EVENTS));

  async function paidResale() {
    const s = await f.seedResale();
    await f.postResale(s.user, s.order);
    await f.worker.tick();
    const payment = await f.row(s.order);
    expect(payment.status).toBe("SUCCEEDED");
    const request = (overrides: Record<string, unknown> = {}) =>
      newMessage(
        "ResaleRefundRequested",
        {
          resale_order_id: s.order,
          listing_id: s.message.data.listing_id,
          payment_id: payment.id,
          amount_vnd: 125000,
          reason: "LATE_PAYMENT" as const,
          ...overrides,
        },
        { trace_id: "resale-refund-trace" },
      );
    const refunds = async () =>
      (
        await f.repo.pool.query(
          "SELECT id,status,reason,amount_vnd::text,batch_id,trace_id FROM refunds WHERE payment_id=$1",
          [payment.id],
        )
      ).rows;
    return { ...s, payment, request, refunds };
  }

  it("creates one PENDING refund for duplicate requests and publishes ResaleRefundCompleted only after the adapter succeeds", async () => {
    const s = await paidResale();
    const message = s.request();
    expect(await deliver(message)).toBe("processed");
    expect(await deliver(message)).toBe("duplicate");
    expect(
      await deliver({
        ...message,
        message_id: randomUUID(),
        data: { ...message.data, reason: "ADMIN_DISPUTE" },
      }),
    ).toBe("processed");
    const rows = await s.refunds();
    expect(rows).toEqual([
      expect.objectContaining({
        status: "PENDING",
        reason: "LATE_PAYMENT",
        amount_vnd: "125000",
        batch_id: null,
        trace_id: "resale-refund-trace",
      }),
    ]);
    const before = await f.repo.pool.query(
      "SELECT 1 FROM outbox_events WHERE message_key=$1 AND event_type LIKE '%RefundCompleted'",
      [s.order],
    );
    expect(before.rowCount).toBe(0);

    await f.app.get(RefundWorker).tick();
    expect((await s.refunds())[0].status).toBe("SUCCEEDED");
    await f.app.get(RefundWorker).tick();
    const events = await f.repo.pool.query(
      "SELECT event_type,payload FROM outbox_events WHERE message_key=$1 AND event_type LIKE '%RefundCompleted'",
      [s.order],
    );
    expect(events.rows).toHaveLength(1);
    expect(events.rows[0].event_type).toBe("ResaleRefundCompleted");
    expect(parseMessage(events.rows[0].payload)).toMatchObject({
      type: "ResaleRefundCompleted",
      trace_id: "resale-refund-trace",
      data: {
        refund_id: rows[0].id,
        payment_id: s.payment.id,
        resale_order_id: s.order,
        amount_vnd: 125000,
      },
    });
    expect(events.rows[0].payload.data).not.toHaveProperty("order_id");
  });

  it("dead-letters requests that do not match Payment's own record and creates no refund", async () => {
    const s = await paidResale();
    const other = await paidResale();
    const orderPayment = await f.seed();
    await f.post(orderPayment.user, orderPayment.order, randomUUID());
    await f.worker.tick();
    const orderPaymentId = (
      await f.repo.pool.query<{ id: string }>(
        "SELECT id FROM payments WHERE ref_id=$1 AND purpose='ORDER'",
        [orderPayment.order],
      )
    ).rows[0].id;
    dead.length = 0;
    const bad = [
      s.request({ amount_vnd: 124999 }),
      s.request({ resale_order_id: other.order }),
      s.request({ payment_id: randomUUID() }),
      s.request({ payment_id: other.payment.id }),
      s.request({ payment_id: orderPaymentId }),
    ];
    for (const message of bad) expect(await deliver(message)).toBe("dead-lettered");
    expect(dead).toHaveLength(bad.length);
    expect(await s.refunds()).toHaveLength(0);
    expect(await other.refunds()).toHaveLength(0);
  });

  it("refuses a resale payment that never succeeded", async () => {
    const s = await f.seedResale();
    await f.postResale(s.user, s.order);
    const pending = await f.row(s.order);
    expect(pending.status).not.toBe("SUCCEEDED");
    const message = newMessage("ResaleRefundRequested", {
      resale_order_id: s.order,
      listing_id: randomUUID(),
      payment_id: pending.id,
      amount_vnd: 125000,
      reason: "LATE_PAYMENT" as const,
    });
    expect(await deliver(message)).toBe("dead-lettered");
    expect(
      (await f.repo.pool.query("SELECT 1 FROM refunds WHERE payment_id=$1", [pending.id])).rowCount,
    ).toBe(0);
  });

  it("rolls back the refund when the request cannot be recorded, then succeeds on redelivery", async () => {
    const s = await paidResale();
    const message = s.request();
    await f.repo.pool.query(
      "ALTER TABLE refunds ADD CONSTRAINT synthetic_refund_failure CHECK (reason <> 'LATE_PAYMENT') NOT VALID",
    );
    try {
      expect(await deliver(message)).toBe("dead-lettered");
    } finally {
      await f.repo.pool.query("ALTER TABLE refunds DROP CONSTRAINT synthetic_refund_failure");
    }
    expect(await s.refunds()).toHaveLength(0);
    expect(await deliver({ ...message, message_id: randomUUID() })).toBe("processed");
    expect(await s.refunds()).toHaveLength(1);
  });

  it("keeps order refunds unchanged: RefundCompleted still carries order_id", async () => {
    const orderPayment = await f.seed();
    const created = await f.post(orderPayment.user, orderPayment.order, randomUUID());
    expect(created.status).toBe(201);
    await f.worker.tick();
    const payment = await f.repo.pool.query(
      "SELECT id FROM payments WHERE ref_id=$1 AND purpose='ORDER'",
      [orderPayment.order],
    );
    await f.repo.pool.query(
      "INSERT INTO refunds(id,payment_id,amount_vnd,reason,trace_id) VALUES(gen_random_uuid(),$1,100000,'LATE_PAYMENT','order-refund')",
      [payment.rows[0].id],
    );
    await f.app.get(RefundWorker).tick();
    const events = await f.repo.pool.query(
      "SELECT payload FROM outbox_events WHERE message_key=$1 AND event_type='RefundCompleted'",
      [orderPayment.order],
    );
    expect(events.rows).toHaveLength(1);
    expect(events.rows[0].payload.data.order_id).toBe(orderPayment.order);
  });
});
