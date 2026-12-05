import { randomUUID } from "node:crypto";
import { parseMessage, Topics } from "@ticketing/event-contracts";
import { startKafka } from "../support/kafka";
import { fixture } from "../support/ticket";
import { internalKey, transferFixture } from "../support/resale-transfer";

async function eventually(check: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("Timed out waiting for the ticket worker effect");
}

describe("S-405 real Kafka: ResaleCompleted → ownership transfer", () => {
  let context: Awaited<ReturnType<typeof fixture>>;
  let broker: Awaited<ReturnType<typeof startKafka>>;
  beforeAll(async () => {
    broker = await startKafka();
    const admin = broker.kafka.admin();
    await admin.connect();
    try {
      await admin.createTopics({
        topics: [
          Topics.BOOKING_ORDERS,
          Topics.PAYMENT_EVENTS,
          Topics.EVENT_LIFECYCLE,
          Topics.RESALE_EVENTS,
          Topics.TICKET_EVENTS,
          Topics.AUDIT_EVENTS,
          `${Topics.RESALE_EVENTS}.dlq`,
        ].map((topic) => ({ topic, numPartitions: 1 })),
        waitForLeaders: true,
      });
    } finally {
      await admin.disconnect();
    }
    context = await fixture({
      TICKET_WORKERS_ENABLED: "true",
      KAFKA_BROKERS: broker.brokers.join(","),
      INTERNAL_API_KEY: internalKey,
    });
  });
  afterAll(async () => {
    await context?.close();
    await broker?.stop();
  });

  it("transfers once for duplicate deliveries, publishes TicketTransferred, reports a business failure and dead-letters a tenant-mismatched sale", async () => {
    const setup = await transferFixture(context);
    // Vé/gate của fixture được phát hành bằng Inbox thủ công; worker thật chỉ xử lý resale.events.
    const observer = broker.kafka.consumer({ groupId: `ticket-observer-${randomUUID()}` });
    const producer = broker.kafka.producer();
    const transferred: ReturnType<typeof parseMessage>[] = [];
    const dead: string[] = [];
    const failures: ReturnType<typeof parseMessage>[] = [];
    await observer.connect();
    await producer.connect();
    try {
      await observer.subscribe({
        topics: [Topics.TICKET_EVENTS, `${Topics.RESALE_EVENTS}.dlq`],
        fromBeginning: true,
      });
      await observer.run({
        eachMessage: async ({ topic, message }) => {
          if (topic.endsWith(".dlq")) {
            dead.push(message.value!.toString());
            return;
          }
          const parsed = parseMessage(JSON.parse(message.value!.toString()));
          if (parsed.type === "TicketTransferred") transferred.push(parsed);
          if (parsed.type === "TicketTransferFailed") failures.push(parsed);
        },
      });
      const sale = setup.completed();
      const broken = setup.completed({ listing_id: randomUUID() }, randomUUID());
      const failing = setup.completed({ listing_id: randomUUID() });
      await producer.send({
        topic: Topics.RESALE_EVENTS,
        acks: -1,
        messages: [sale, sale, { ...sale, message_id: randomUUID() }, broken, failing].map(
          (message) => ({
            key: setup.listingId,
            value: JSON.stringify(message),
          }),
        ),
      });
      await eventually(async () => transferred.length >= 1);
      await eventually(async () => (await setup.state()).secret_version === 2);
      await eventually(async () => dead.length === 1);
      expect(JSON.parse(dead[0]).message_id).toBe(broken.message_id);
      expect(await setup.state()).toMatchObject({
        owner_user_id: sale.data.buyer_id,
        status: "ACTIVE",
        secret_version: 2,
      });
      await eventually(async () => failures.length >= 1);
      expect(failures).toHaveLength(1);
      expect(failures[0].data).toMatchObject({
        resale_order_id: failing.data.resale_order_id,
        reason: "BINDING_MISMATCH",
      });
      expect(transferred).toHaveLength(1);
      expect(transferred[0].data).toMatchObject({
        ticket_id: setup.ticketId,
        to_user_id: sale.data.buyer_id,
        secret_version: 2,
      });
    } finally {
      await observer.disconnect();
      await producer.disconnect();
    }
  });
});
