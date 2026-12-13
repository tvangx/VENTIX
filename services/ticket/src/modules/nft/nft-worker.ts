import {
  BeforeApplicationShutdown,
  Inject,
  Injectable,
  OnApplicationBootstrap,
} from "@nestjs/common";
import { Logger } from "@ticketing/common";
import { Topics } from "@ticketing/event-contracts";
import { createInboxConsumer, InboxConsumer } from "@ticketing/outbox-inbox";
import { Kafka, logLevel } from "kafkajs";
import { Counter } from "prom-client";
import { ENV, LOGGER } from "../../app.tokens";
import { Env } from "../../config/env.schema";
import { MetricsService } from "../../metrics/metrics";
import { TicketRepository } from "../tickets/ticket.repository";
import { EvmMinter } from "./evm-minter";
import { MockMinter } from "./minter";
import { NftTxRepository } from "./nft-tx.repository";
import { NftHandler } from "./nft.handler";
import { NftRepository } from "./nft.repository";
import { NftRunner, NftSyncRunner } from "./nft-runner";
import { PinataStore } from "./pinata";

@Injectable()
export class NftWorker implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private consumer?: InboxConsumer;
  private timer?: ReturnType<typeof setTimeout>;
  private active?: Promise<void>;
  private stopped = false;
  private readonly runner: NftRunner;
  private readonly syncRunner: NftSyncRunner;
  private chain?: EvmMinter;

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(LOGGER) private readonly logger: Logger,
    private readonly tickets: TicketRepository,
    private readonly handler: NftHandler,
    repo: NftRepository,
    txs: NftTxRepository,
    metrics: MetricsService,
  ) {
    const outcomes = new Counter({
      name: "ticket_nft_attempts_total",
      help: "Persisted NFT mint attempt outcomes",
      labelNames: ["outcome"],
      registers: [metrics.registry],
    });
    const syncs = new Counter({
      name: "ticket_nft_sync_attempts_total",
      help: "Persisted NFT transfer/revocation attempt outcomes",
      labelNames: ["outcome"],
      registers: [metrics.registry],
    });
    const options = {
      maxAttempts: env.NFT_MAX_ATTEMPTS,
      leaseMs: env.NFT_LEASE_MS,
      timeoutMs: env.NFT_TIMEOUT_MS,
      retryBaseMs: env.NFT_RETRY_BASE_MS,
      retryMaxMs: env.NFT_RETRY_MAX_MS,
    };
    const minter = this.createMinter(txs);
    this.syncRunner = new NftSyncRunner(
      repo,
      minter,
      { ...options, provider: env.NFT_PROVIDER },
      (job, outcome) => {
        syncs.inc({ outcome });
        this.logger.info(
          { request_id: job.ticket_id, trace_id: job.trace_id, outcome, attempt: job.attempts },
          "NFT sync attempt finished",
        );
      },
    );
    this.runner = new NftRunner(repo, minter, options, (job, outcome) => {
      outcomes.inc({ outcome });
      this.logger.info(
        {
          request_id: job.source_message_id,
          trace_id: job.trace_id,
          outcome,
          attempt: job.attempts,
        },
        "NFT mint attempt finished",
      );
    });
  }

  private createMinter(txs: NftTxRepository): EvmMinter | MockMinter {
    const env = this.env;
    // Env schema đã bắt buộc đủ biến khi worker AMOY bật; worker tắt thì không cần khóa.
    if (env.NFT_PROVIDER !== "AMOY" || env.NFT_WORKER_ENABLED !== "true") return new MockMinter();
    this.chain = new EvmMinter(
      {
        rpcUrl: env.NFT_RPC_URL!,
        chainId: env.NFT_CHAIN_ID,
        contractAddress: env.NFT_CONTRACT_ADDRESS!,
        privateKey: env.NFT_PRIVATE_KEY!,
        holderSecret: env.NFT_HOLDER_SECRET!,
        minPriorityFeeGwei: env.NFT_MIN_PRIORITY_FEE_GWEI,
        maxFeeGwei: env.NFT_MAX_FEE_GWEI,
        pendingDelayMs: env.NFT_PENDING_DELAY_MS,
        stuckMs: env.NFT_TX_STUCK_MS,
        deadlineMs: Math.floor(env.NFT_TIMEOUT_MS * 0.8),
      },
      txs,
      new PinataStore(env.PINATA_JWT!, env.NFT_PENDING_DELAY_MS),
    );
    return this.chain;
  }

  async onApplicationBootstrap(): Promise<void> {
    if (this.env.NFT_WORKER_ENABLED !== "true") return;
    const kafka = new Kafka({
      clientId: "ticket-nft",
      brokers: this.env.KAFKA_BROKERS.split(",").map((broker) => broker.trim()),
      logLevel: logLevel.NOTHING,
    });
    this.consumer = createInboxConsumer({
      kafka,
      db: this.tickets.db,
      groupId: "ticket-nft-v1",
      consumerName: "ticket-nft-v1",
      topics: [Topics.TICKET_EVENTS],
      logger: this.logger,
      handler: (executor, message) => this.handler.handle(executor, message),
    });
    try {
      await this.consumer.start();
    } catch (error) {
      await this.consumer.stop();
      throw error;
    }
    this.schedule(0);
  }

  private schedule(delay: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.active = this.tick();
    }, delay);
  }

  private async tick(): Promise<void> {
    let delay = this.env.NFT_POLL_MS;
    try {
      const minted = await this.runner.runOnce();
      const synced = await this.syncRunner.runOnce();
      // Hoãn (đang chờ chuỗi) không được quay vòng liên tục.
      if ([minted, synced].some((outcome) => outcome !== "IDLE" && outcome !== "DEFERRED"))
        delay = 0;
    } catch {
      this.logger.warn(
        { request_id: "nft-worker", trace_id: "nft-worker" },
        "NFT queue unavailable; retrying on next poll",
      );
    } finally {
      this.schedule(delay);
    }
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    const results = await Promise.allSettled([this.consumer?.stop(), this.active]);
    this.chain?.destroy();
    for (const result of results) if (result.status === "rejected") throw result.reason;
  }
}
