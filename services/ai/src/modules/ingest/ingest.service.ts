import {
  Inject,
  Injectable,
  Module,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from "@nestjs/common";
import type { Logger } from "@ticketing/common";
import { Topics } from "@ticketing/event-contracts";
import { createInboxConsumer, InboxConsumer, pgDatabase } from "@ticketing/outbox-inbox";
import { Kafka, logLevel } from "kafkajs";
import type { Pool } from "pg";
import { ENV, LOGGER, PG_POOL } from "../../app.tokens";
import type { Env } from "../../config/env.schema";
import { DbModule } from "../../db/db-health.service";
import { MetricsService } from "../../metrics/metrics";
import { CatalogClient, HttpCatalogClient } from "./catalog-client";
import { handleEventLifecycle } from "./event-lifecycle.handler";
import { handleOrderConfirmed } from "./order-confirmed.handler";

/** Tên consumer ghi vào `processed_events`; đổi tên = xử lý lại từ đầu, nên phải giữ ổn định. */
export const EVENT_CONSUMER = "ai-event-lifecycle";
export const ORDER_CONSUMER = "ai-booking-orders";

/**
 * Hai consumer Inbox giữ `items` và `interactions` đồng bộ (AI-02). Mỗi message: ghi `processed_events`
 * và handler trong cùng transaction; sai schema hoặc hết lượt thử thì vào `<topic>.dlq`.
 * Consumer group riêng của ai-service: lỗi ở đây không ảnh hưởng luồng mua vé.
 */
@Injectable()
export class IngestService implements OnApplicationBootstrap, OnModuleDestroy {
  private consumers: InboxConsumer[] = [];
  private readonly catalog: CatalogClient;

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(LOGGER) private readonly logger: Logger,
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly metrics: MetricsService,
  ) {
    this.catalog = new HttpCatalogClient(env.CATALOG_BASE_URL, env.CATALOG_TIMEOUT_MS);
  }

  async onApplicationBootstrap(): Promise<void> {
    if (this.env.AI_INGEST_ENABLED) await this.start();
  }

  /** Module này import DbModule nên được hủy trước: consumer dừng trước khi pool `pg` đóng. */
  async onModuleDestroy(): Promise<void> {
    await this.stop();
  }

  async start(): Promise<void> {
    if (this.consumers.length) return;
    const kafka = new Kafka({
      clientId: "ai-ingest",
      brokers: this.env.KAFKA_BROKERS,
      logLevel: logLevel.NOTHING,
    });
    const db = pgDatabase(this.pool);
    const common = {
      kafka,
      db,
      logger: this.logger,
      maxAttempts: this.env.AI_INGEST_MAX_ATTEMPTS,
      baseBackoffMs: Math.min(1000, this.env.AI_INGEST_MAX_BACKOFF_MS),
      maxBackoffMs: this.env.AI_INGEST_MAX_BACKOFF_MS,
    };
    this.consumers = [
      createInboxConsumer({
        ...common,
        groupId: EVENT_CONSUMER,
        consumerName: EVENT_CONSUMER,
        topics: [Topics.EVENT_LIFECYCLE],
        handler: async (exec, message) => {
          const result = await handleEventLifecycle(exec, this.catalog, message);
          this.record(EVENT_CONSUMER, result, message.message_id, message.type);
        },
      }),
      createInboxConsumer({
        ...common,
        groupId: ORDER_CONSUMER,
        consumerName: ORDER_CONSUMER,
        topics: [Topics.BOOKING_ORDERS],
        handler: async (exec, message) => {
          const result = await handleOrderConfirmed(exec, this.catalog, message);
          const label = !result ? "ignored" : (result.skipped ?? "recorded");
          this.record(ORDER_CONSUMER, label, message.message_id, message.type);
        },
      }),
    ];
    for (const consumer of this.consumers) await consumer.start();
  }

  async stop(): Promise<void> {
    const consumers = this.consumers;
    this.consumers = [];
    for (const consumer of consumers) await consumer.stop();
  }

  private record(consumer: string, result: string, messageId: string, type: string): void {
    this.metrics.ingest.inc({ consumer, result });
    if (result === "ignored") return;
    // Chỉ id và loại message: không log nội dung, user_id hay số tiền.
    this.logger.info(
      { consumer, message_id: messageId, request_id: messageId, type, result },
      "ai ingest applied",
    );
  }
}

@Module({
  imports: [DbModule],
  providers: [IngestService],
  exports: [IngestService],
})
export class IngestModule {}
