import {
  BeforeApplicationShutdown,
  Inject,
  Injectable,
  OnApplicationBootstrap,
} from "@nestjs/common";
import type { Logger } from "@ticketing/common";
import { Topics } from "@ticketing/event-contracts";
import { createInboxConsumer, pgDatabase, type InboxConsumer } from "@ticketing/outbox-inbox";
import { Kafka, logLevel } from "kafkajs";
import { Pool } from "pg";
import { ENV, LOGGER } from "../app.tokens";
import type { Env } from "../config/env.schema";
import { EmailSender } from "./email-sender";
import { handleMessage } from "./notify.handler";

const POLL_MS = 1000;

/** Nhận sự kiện đơn hàng, vé và sàn bán lại, tạo thông báo rồi gửi email. */
@Injectable()
export class NotificationWorker implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private pool?: Pool;
  private consumer?: InboxConsumer;
  private timer?: NodeJS.Timeout;
  private sending?: Promise<void>;
  private stopped = false;

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (this.env.NOTIFICATION_WORKERS_ENABLED !== "true") return;
    this.pool = new Pool({ connectionString: this.env.DATABASE_URL, max: 5 });
    // Lỗi của client nhàn rỗi (DB restart) không được làm sập process.
    this.pool.on("error", () => undefined);
    const db = pgDatabase(this.pool);
    this.consumer = createInboxConsumer({
      kafka: new Kafka({
        clientId: "notification",
        brokers: this.env.KAFKA_BROKERS.split(",").map((broker) => broker.trim()),
        logLevel: logLevel.NOTHING,
      }),
      db,
      groupId: "notification-v1",
      consumerName: "notification-v1",
      topics: [
        Topics.BOOKING_ORDERS,
        Topics.TICKET_EVENTS,
        Topics.RESALE_EVENTS,
        Topics.PAYMENT_EVENTS,
      ],
      logger: this.logger,
      handler: handleMessage,
    });
    try {
      await this.consumer.start();
    } catch (error) {
      await this.beforeApplicationShutdown();
      throw error;
    }
    this.schedule(new EmailSender(this.env, db));
  }

  private schedule(sender: EmailSender): void {
    this.timer = setTimeout(() => {
      this.sending = this.sendAll(sender).finally(() => {
        if (!this.stopped) this.schedule(sender);
      });
    }, POLL_MS);
  }

  private async sendAll(sender: EmailSender): Promise<void> {
    try {
      while (!this.stopped && (await sender.sendNext()));
    } catch (error) {
      this.logger.error({ err: error }, "email worker failed");
    }
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    await Promise.allSettled([this.consumer?.stop(), this.sending]);
    await this.pool?.end();
    this.pool = undefined;
  }
}
