import {
  Inject,
  Injectable,
  Module,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from "@nestjs/common";
import type { Logger } from "@ticketing/common";
import type { Pool } from "pg";
import { ENV, LLM_CLIENT, LOGGER, PG_POOL } from "../../app.tokens";
import type { Env } from "../../config/env.schema";
import { DbModule } from "../../db/db-health.service";
import { MetricsService } from "../../metrics/metrics";
import { AiCoreModule } from "../ai-core/ai-core.module";
import { HttpCatalogClient } from "../ingest/catalog-client";
import { KbRetriever } from "../kb/kb-retriever";
import { KbModule } from "../kb/kb.module";
import type { LlmClient } from "../llm/llm.types";
import { CHAT_PROMPT, loadPrompt } from "./chat-prompt";
import { CHAT_ROUTE_PROMPT } from "./chat-router";
import { ChatFeedbackService } from "./chat-feedback.service";
import { ChatController } from "./chat.controller";
import { PgChatStore } from "./chat.repository";
import { ChatService } from "./chat.service";
import { CHAT_EVENT_PROMPT } from "./event-context";
import {
  FixedWindowRateLimiter,
  HttpPersonalDataClient,
  PersonalToolRunner,
} from "./personal-tools";

/** Lượt xóa đầu chạy sau khi khởi động một chút, không tranh tài nguyên lúc service mới lên. */
const FIRST_PURGE_DELAY_MS = 60_000;

/** Job xóa lịch sử chat quá 30 ngày (ADR-0026 quyết định 7). `CHAT_PURGE_INTERVAL_S=0` thì tắt. */
@Injectable()
export class ChatPurgeScheduler implements OnApplicationBootstrap, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<unknown> | null = null;

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(LOGGER) private readonly logger: Logger,
    private readonly store: PgChatStore,
  ) {}

  onApplicationBootstrap(): void {
    const intervalMs = this.env.CHAT_PURGE_INTERVAL_S * 1000;
    if (intervalMs <= 0) return;
    const tick = (): void => {
      this.running = this.purge();
      this.timer = setTimeout(tick, intervalMs);
      this.timer.unref();
    };
    this.timer = setTimeout(tick, Math.min(FIRST_PURGE_DELAY_MS, intervalMs));
    this.timer.unref();
  }

  /** Một lượt xóa; lỗi chỉ ghi log (lượt sau thử lại). */
  async purge(): Promise<void> {
    try {
      const deleted = await this.store.purgeExpired();
      this.logger.info({ job: "chat-purge", ...deleted }, "expired chat history purged");
    } catch (error: unknown) {
      const reason = error instanceof Error ? error.name : "unknown";
      this.logger.error({ job: "chat-purge", reason }, "chat purge failed");
    }
  }

  /** Chờ lượt đang chạy xong trước khi pool `pg` đóng. */
  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await this.running;
  }
}

/** Chat RAG (AI-06): POST /v1/chat + job xóa lịch sử hết hạn. */
@Module({
  imports: [DbModule, AiCoreModule, KbModule],
  controllers: [ChatController],
  providers: [
    {
      provide: PgChatStore,
      inject: [PG_POOL],
      useFactory: (pool: Pool) => new PgChatStore(pool),
    },
    {
      provide: ChatService,
      inject: [ENV, LOGGER, KbRetriever, LLM_CLIENT, PgChatStore, MetricsService],
      useFactory: (
        env: Env,
        logger: Logger,
        retriever: KbRetriever,
        llm: LlmClient,
        store: PgChatStore,
        metrics: MetricsService,
      ) =>
        new ChatService(retriever, llm, store, {
          topK: env.CHAT_TOP_K,
          minVectorScore: env.CHAT_MIN_VECTOR_SCORE,
          minLexicalCoverage: env.CHAT_MIN_LEXICAL_COVERAGE,
          supportUrl: env.CHAT_SUPPORT_URL,
          // Đọc file prompt một lần lúc khởi động: thiếu file thì service không lên (fail-fast).
          prompt: loadPrompt(CHAT_PROMPT.name, CHAT_PROMPT.version),
          routePrompt: loadPrompt(CHAT_ROUTE_PROMPT.name, CHAT_ROUTE_PROMPT.version),
          eventPrompt: loadPrompt(CHAT_EVENT_PROMPT.name, CHAT_EVENT_PROMPT.version),
          catalog: new HttpCatalogClient(env.CATALOG_BASE_URL, env.CATALOG_TIMEOUT_MS),
          historyTurns: env.CHAT_HISTORY_TURNS,
          logger,
          metrics: metrics.chat,
          onMasked: (counts) => metrics.ai.countMasked(counts),
          personalTools: new PersonalToolRunner(
            new HttpPersonalDataClient(
              env.CHAT_TOOL_BASE_URL ?? env.CATALOG_BASE_URL,
              env.CHAT_TOOL_TIMEOUT_MS,
            ),
            new FixedWindowRateLimiter(env.CHAT_TOOL_RATE_LIMIT_PER_MIN, 60_000),
          ),
        }),
    },
    {
      provide: ChatFeedbackService,
      inject: [PgChatStore, MetricsService],
      useFactory: (store: PgChatStore, metrics: MetricsService) =>
        new ChatFeedbackService(store, metrics.chat),
    },
    ChatPurgeScheduler,
  ],
  exports: [ChatService],
})
export class ChatModule {}
