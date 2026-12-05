import { randomUUID } from "node:crypto";
import { newMessage, parseMessage, Topics } from "@ticketing/event-contracts";
import { startKafka } from "../../../ticket/test/support/kafka";
import { listingStack } from "../support/listing-stack";
import { sale, settle } from "../support/purchase-stack";

async function eventually(check: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("Timed out waiting for the resale worker effect");
}

describe("S-405 real Kafka: payment → escrow → ResaleCompleted → TicketTransferred", () => {
  let context: Awaited<ReturnType<typeof listingStack>>;
  let broker: Awaited<ReturnType<typeof startKafka>>;
  beforeAll(async () => {
    broker = await startKafka();
    const admin = broker.kafka.admin();
    await admin.connect();
    try {
      await admin.createTopics({
        topics: [
          Topics.TICKET_EVENTS,
          `${Topics.TICKET_EVENTS}.dlq`,
          Topics.PAYMENT_EVENTS,
          Topics.EVENT_LIFECYCLE,
          `${Topics.PAYMENT_EVENTS}.dlq`,
          Topics.RESALE_EVENTS,
          Topics.AUDIT_EVENTS,
        ].map((topic) => ({ topic, numPartitions: 1 })),
        waitForLeaders: true,
      });
    } finally {
      await admin.disconnect();
    }
    context = await listingStack({
      RESALE_WORKERS_ENABLED: "true",
      KAFKA_BROKERS: broker.brokers.join(","),
      RESALE_ORDER_SWEEP_POLL_MS: 100,
      RESALE_ESCROW_RELEASE_POLL_MS: 100,
    });
  });
  afterAll(async () => {
    await context?.close();
    await broker?.stop();
  });

  it("relays one ResaleOrderAwaitingPayment and one ResaleCompleted per order, completes on TicketTransferred and expires stale orders", async () => {
    const observer = broker.kafka.consumer({ groupId: `resale-observer-${randomUUID()}` });
    const producer = broker.kafka.producer();
    const seen: ReturnType<typeof parseMessage>[] = [];
    const keys = new Map<string, string>();
    const dead: string[] = [];
    await observer.connect();
    await producer.connect();
    try {
      await observer.subscribe({
        topics: [Topics.RESALE_EVENTS, `${Topics.PAYMENT_EVENTS}.dlq`],
        fromBeginning: true,
      });
      await observer.run({
        eachMessage: async ({ topic, message }) => {
          if (topic.endsWith(".dlq")) {
            dead.push(message.value!.toString());
            return;
          }
          const parsed = parseMessage(JSON.parse(message.value!.toString()));
          seen.push(parsed);
          keys.set(parsed.message_id, message.key!.toString());
        },
      });
      const current = await sale(context);
      const order = await current.order();
      await eventually(async () =>
        seen.some(
          (message) =>
            message.type === "ResaleOrderAwaitingPayment" &&
            message.data.resale_order_id === order.id,
        ),
      );
      const payment = current.succeeded(order.id);
      await producer.send({
        topic: Topics.PAYMENT_EVENTS,
        acks: -1,
        messages: [payment, payment, { ...payment, message_id: randomUUID() }]
          .map((message) => ({ key: order.id, value: JSON.stringify(message) }))
          .concat([{ key: randomUUID(), value: "{broken" }]),
      });
      await eventually(
        async () => (await current.orderRow(order.id)).status === "PAID" && dead.length === 1,
      );
      await eventually(async () =>
        seen.some(
          (message) =>
            message.type === "ResaleCompleted" && message.data.resale_order_id === order.id,
        ),
      );
      expect(
        seen.filter(
          (message) =>
            message.type === "ResaleCompleted" && message.data.resale_order_id === order.id,
        ),
      ).toHaveLength(1);
      const completed = seen.find((message) => message.type === "ResaleCompleted")!;
      expect(keys.get(completed.message_id)).toBe(current.listing.id);
      expect(dead).toEqual(["{broken"]);
      expect(
        await current.sql("SELECT 1 FROM escrow_holds WHERE resale_order_id=$1", [order.id]),
      ).toHaveLength(1);

      const transferred = newMessage(
        "TicketTransferred",
        {
          ticket_id: current.listing.ticket_id,
          from_user_id: current.seller.order.data.user_id,
          to_user_id: current.buyerId,
          secret_version: 2,
          resale_order_id: order.id,
        },
        { tenant_id: current.seller.order.tenant_id },
      );
      await producer.send({
        topic: Topics.TICKET_EVENTS,
        acks: -1,
        messages: [{ key: current.listing.ticket_id, value: JSON.stringify(transferred) }],
      });
      await eventually(async () => (await current.orderRow(order.id)).status === "COMPLETED");

      // Sweeper của worker thật hết hạn đơn quá hạn mà không cần gọi tay.
      const stale = await sale(context);
      const staleOrder = await stale.order();
      await stale.sql("UPDATE resale_orders SET expires_at=now()-interval '1 second' WHERE id=$1", [
        staleOrder.id,
      ]);
      await eventually(async () => (await stale.orderRow(staleOrder.id)).status === "EXPIRED");
    } finally {
      await observer.disconnect();
      await producer.disconnect();
    }
  });

  it("relays ResaleRefundRequested for a late payment and closes the order on ResaleRefundCompleted", async () => {
    const observer = broker.kafka.consumer({ groupId: `resale-refund-observer-${randomUUID()}` });
    const producer = broker.kafka.producer();
    const seen: { message: ReturnType<typeof parseMessage>; key: string }[] = [];
    await observer.connect();
    await producer.connect();
    try {
      await observer.subscribe({ topics: [Topics.RESALE_EVENTS], fromBeginning: true });
      await observer.run({
        eachMessage: async ({ message }) => {
          seen.push({
            message: parseMessage(JSON.parse(message.value!.toString())),
            key: message.key!.toString(),
          });
        },
      });
      const current = await sale(context);
      const order = await current.order();
      await current.sql(
        "UPDATE resale_orders SET expires_at=now()-interval '1 second' WHERE id=$1",
        [order.id],
      );
      await eventually(async () => (await current.orderRow(order.id)).status === "EXPIRED");
      const payment = current.succeeded(order.id);
      await producer.send({
        topic: Topics.PAYMENT_EVENTS,
        acks: -1,
        messages: [payment, { ...payment, message_id: randomUUID() }].map((message) => ({
          key: order.id,
          value: JSON.stringify(message),
        })),
      });
      await eventually(async () =>
        seen.some(
          ({ message }) =>
            message.type === "ResaleRefundRequested" && message.data.resale_order_id === order.id,
        ),
      );
      const requests = seen.filter(
        ({ message }) =>
          message.type === "ResaleRefundRequested" && message.data.resale_order_id === order.id,
      );
      expect(requests).toHaveLength(1);
      expect(requests[0].key).toBe(current.listing.id);
      await producer.send({
        topic: Topics.PAYMENT_EVENTS,
        acks: -1,
        messages: [
          {
            key: order.id,
            value: JSON.stringify(
              newMessage("ResaleRefundCompleted", {
                refund_id: randomUUID(),
                payment_id: payment.data.payment_id,
                resale_order_id: order.id,
                amount_vnd: 120,
              }),
            ),
          },
        ],
      });
      await eventually(async () => (await current.orderRow(order.id)).status === "REFUNDED");
    } finally {
      await observer.disconnect();
      await producer.disconnect();
    }
  });

  it("releases escrow through the real worker after event.lifecycle reports an event that ended over 24 hours ago", async () => {
    const producer = broker.kafka.producer();
    await producer.connect();
    try {
      const current = await sale(context);
      const done = await settle(context, current);
      expect((await done.escrow()).status).toBe("HELD");
      await producer.send({
        topic: Topics.EVENT_LIFECYCLE,
        acks: -1,
        messages: [
          {
            key: current.listing.event_id,
            value: JSON.stringify(
              newMessage("EventApproved", {
                event_id: current.listing.event_id,
                organizer_id: current.seller.order.tenant_id,
                title: "Synthetic",
                start_at: "2026-11-12T00:00:00.000Z",
                end_at: new Date(Date.now() - 48 * 3600_000).toISOString(),
                event_version: 1,
                ticket_classes: [],
                sale_phases: [],
              }),
            ),
          },
        ],
      });
      await eventually(async () => (await done.escrow()).status === "RELEASED");
      expect(await done.escrow()).toMatchObject({ release_reason: "EVENT_ENDED" });
    } finally {
      await producer.disconnect();
    }
  });
});
