import {
  BeforeApplicationShutdown,
  Inject,
  Injectable,
  OnApplicationBootstrap,
} from "@nestjs/common";
import type { Logger } from "@ticketing/common";
import { Topics } from "@ticketing/event-contracts";
import {
  createInboxConsumer,
  createRelayMetrics,
  OutboxRelay,
  pgDatabase,
  type InboxConsumer,
} from "@ticketing/outbox-inbox";
import { Kafka, logLevel } from "kafkajs";
import { Pool } from "pg";
import { ENV, LOGGER } from "../app.tokens";
import type { Env } from "../config/env.schema";
import { MetricsService } from "../metrics/metrics";
import { handleOrder } from "./stock.handler";

/** Nhận sự kiện đơn hàng từ booking và phát kết quả giữ kho. */
@Injectable()
export class StockWorker implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private pool?: Pool;
  private consumer?: InboxConsumer;
  private relay?: OutboxRelay;

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(LOGGER) private readonly logger: Logger,
    private readonly metrics: MetricsService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (this.env.MERCH_WORKERS_ENABLED !== "true") return;
    const kafka = new Kafka({
      clientId: "merch",
      brokers: this.env.KAFKA_BROKERS.split(",").map((broker) => broker.trim()),
      logLevel: logLevel.NOTHING,
    });
    this.pool = new Pool({ connectionString: this.env.DATABASE_URL, max: 5 });
    // Lỗi của client nhàn rỗi (DB restart) không được làm sập process.
    this.pool.on("error", () => undefined);
    const db = pgDatabase(this.pool);
    this.consumer = createInboxConsumer({
      kafka,
      db,
      groupId: "merch-stock-v1",
      consumerName: "merch-stock-v1",
      topics: [Topics.BOOKING_ORDERS],
      logger: this.logger,
      handler: handleOrder,
    });
    this.relay = new OutboxRelay({
      kafka,
      db,
      logger: this.logger,
      metrics: createRelayMetrics(this.metrics.registry),
    });
    try {
      await this.consumer.start();
      await this.relay.start();
    } catch (error) {
      await this.beforeApplicationShutdown();
      throw error;
    }
  }

  async beforeApplicationShutdown(): Promise<void> {
    await Promise.allSettled([this.consumer?.stop(), this.relay?.stop()]);
    await this.pool?.end();
    this.pool = undefined;
  }
}
