import { createServer } from "node:net";
import { Kafka, logLevel } from "kafkajs";
import { GenericContainer, Wait } from "testcontainers";

/** Kafka KRaft một node, cùng image với compose dev (KAFKA_VERSION=3.8.0) và test của booking. */
export async function startAiKafka() {
  const port = await new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const selected = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(selected));
    });
  });
  const container = await new GenericContainer("apache/kafka:3.8.0")
    .withExposedPorts({ container: port, host: port })
    .withEnvironment({
      KAFKA_NODE_ID: "1",
      KAFKA_PROCESS_ROLES: "broker,controller",
      KAFKA_LISTENERS: `PLAINTEXT://:${port},CONTROLLER://:9093`,
      KAFKA_ADVERTISED_LISTENERS: `PLAINTEXT://127.0.0.1:${port}`,
      KAFKA_CONTROLLER_LISTENER_NAMES: "CONTROLLER",
      KAFKA_LISTENER_SECURITY_PROTOCOL_MAP: "CONTROLLER:PLAINTEXT,PLAINTEXT:PLAINTEXT",
      KAFKA_CONTROLLER_QUORUM_VOTERS: "1@localhost:9093",
      KAFKA_INTER_BROKER_LISTENER_NAME: "PLAINTEXT",
      KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR: "1",
      KAFKA_TRANSACTION_STATE_LOG_REPLICATION_FACTOR: "1",
      KAFKA_TRANSACTION_STATE_LOG_MIN_ISR: "1",
      KAFKA_GROUP_INITIAL_REBALANCE_DELAY_MS: "0",
      KAFKA_AUTO_CREATE_TOPICS_ENABLE: "false",
    })
    .withWaitStrategy(Wait.forLogMessage(/Kafka Server started/))
    .withStartupTimeout(120000)
    .start();
  const brokers = [`127.0.0.1:${port}`];
  const kafka = new Kafka({ clientId: "ai-ingest-test", brokers, logLevel: logLevel.NOTHING });
  try {
    const admin = kafka.admin();
    await admin.connect();
    try {
      await admin.createTopics({
        waitForLeaders: true,
        topics: [
          "event.lifecycle",
          "event.lifecycle.dlq",
          "booking.orders",
          "booking.orders.dlq",
        ].map((topic) => ({ topic, numPartitions: topic.endsWith(".dlq") ? 1 : 3 })),
      });
    } finally {
      await admin.disconnect();
    }
  } catch (error) {
    await container.stop();
    throw error;
  }

  /** Tổng số message đã ghi vào topic (high watermark của mọi partition). */
  async function messageCount(topic: string): Promise<number> {
    const admin = kafka.admin();
    await admin.connect();
    try {
      const offsets = await admin.fetchTopicOffsets(topic);
      return offsets.reduce((sum, partition) => sum + Number(partition.high), 0);
    } finally {
      await admin.disconnect();
    }
  }

  return { kafka, brokers, messageCount, close: () => container.stop() };
}
export type AiKafka = Awaited<ReturnType<typeof startAiKafka>>;

export async function pollUntil(check: () => Promise<boolean>, timeoutMs = 30000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`condition not met within ${timeoutMs} ms`);
}
