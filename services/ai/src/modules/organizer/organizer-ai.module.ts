import { Module } from "@nestjs/common";
import type { Logger } from "@ticketing/common";
import type { Pool } from "pg";
import { ENV, LLM_CLIENT, LOGGER, PG_POOL } from "../../app.tokens";
import type { Env } from "../../config/env.schema";
import { DbModule } from "../../db/db-health.service";
import { MetricsService } from "../../metrics/metrics";
import { AiCoreModule } from "../ai-core/ai-core.module";
import { loadPrompt } from "../chat/chat-prompt";
import { FixedWindowRateLimiter } from "../chat/personal-tools";
import type { LlmClient } from "../llm/llm.types";
import { RecommendReader } from "../recommend/recommend.repository";
import { HttpFinanceStatsClient } from "./finance-client";
import { OrganizerAiController } from "./organizer-ai.controller";
import { OrganizerAiService } from "./organizer-ai.service";

export const DRAFT_PROMPT = { name: "description-draft", version: "v1" } as const;
export const SUMMARY_PROMPT = { name: "sales-summary", version: "v1" } as const;

/** Nháp mô tả và tóm tắt bán vé cho ban tổ chức (AI-15): /v1/organizer/*. */
@Module({
  imports: [DbModule, AiCoreModule],
  controllers: [OrganizerAiController],
  providers: [
    {
      provide: OrganizerAiService,
      inject: [ENV, LOGGER, PG_POOL, LLM_CLIENT, MetricsService],
      useFactory: (
        env: Env,
        logger: Logger,
        pool: Pool,
        llm: LlmClient,
        metrics: MetricsService,
      ) => {
        const reader = new RecommendReader(pool);
        return new OrganizerAiService(
          llm,
          // Gốc Kong dùng chung với công cụ chỉ đọc của chatbot (AI-14): gọi bằng JWT người dùng.
          new HttpFinanceStatsClient(
            env.CHAT_TOOL_BASE_URL ?? env.CATALOG_BASE_URL,
            env.CHAT_TOOL_TIMEOUT_MS,
          ),
          () => reader.categories(),
          {
            // Đọc file prompt một lần lúc khởi động: thiếu file thì service không lên (fail-fast).
            draftPrompt: loadPrompt(DRAFT_PROMPT.name, DRAFT_PROMPT.version),
            summaryPrompt: loadPrompt(SUMMARY_PROMPT.name, SUMMARY_PROMPT.version),
            limiter: new FixedWindowRateLimiter(env.ORGANIZER_AI_RATE_LIMIT_PER_MIN, 60_000),
            logger,
            metrics: metrics.organizerAi,
            onMasked: (counts) => metrics.ai.countMasked(counts),
          },
        );
      },
    },
  ],
})
export class OrganizerAiModule {}
