import { Module } from "@nestjs/common";
import { GoogleGenAI } from "@google/genai";
import type { Logger } from "@ticketing/common";
import type { Pool } from "pg";
import { EMBEDDER, ENV, LLM_CLIENT, LOGGER, PG_POOL } from "../../app.tokens";
import type { Env } from "../../config/env.schema";
import { DbModule } from "../../db/db-health.service";
import { MetricsService } from "../../metrics/metrics";
import {
  EmbeddingBackend,
  GeminiEmbeddingBackend,
  MockEmbeddingBackend,
  ResilientEmbedder,
} from "../embedding/embedder";
import { FixtureEmbeddingBackend, loadEmbeddingFixture } from "../embedding/embedding-fixture";
import { BudgetLedger } from "../llm/budget-ledger";
import { CircuitBreaker } from "../llm/circuit-breaker";
import { ResilientLlmClient } from "../llm/llm-client";
import type { LlmProvider } from "../llm/llm.types";
import { GeminiLlmProvider } from "../llm/providers/gemini.provider";
import { MockLlmProvider } from "../llm/providers/mock.provider";
import { ResilientExecutor } from "../llm/resilient-executor";
import { PgUsageStore } from "../llm/usage-store";
import { AiSwitch } from "./ai-switch";

/** Một client SDK cho cả LLM và embedding; chỉ tạo khi LLM_PROVIDER=gemini (khóa đã được env kiểm). */
function geminiClient(env: Env): GoogleGenAI {
  return new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
}

function executor(
  env: Env,
  logger: Logger,
  pool: Pool,
  metrics: MetricsService,
  ledger: BudgetLedger,
  provider: string,
  model: string,
): ResilientExecutor {
  return new ResilientExecutor(
    {
      provider,
      model,
      timeoutMs: env.LLM_TIMEOUT_MS,
      dailyTokenBudget: env.LLM_DAILY_TOKEN_BUDGET,
      // MỘT sổ giữ chỗ cho cả LLM và embedding: hai executor dùng chung một trần token/ngày.
      ledger,
      // Breaker riêng cho LLM và embedding: embedding lỗi không được chặn chat và ngược lại.
      breaker: new CircuitBreaker({
        failureThreshold: env.LLM_CB_FAILURES,
        cooldownMs: env.LLM_CB_COOLDOWN_MS,
      }),
      usage: new PgUsageStore(pool),
      logger,
      retry: {
        maxRetries: env.LLM_RETRY_MAX,
        baseDelayMs: env.LLM_RETRY_BASE_MS,
        maxDelayMs: env.LLM_RETRY_MAX_DELAY_MS,
      },
    },
    metrics.ai,
  );
}

/**
 * Nền tảng AI dùng chung (AI_PLAN §2): LlmClient, Embedder, công tắc AI_ENABLED.
 * Mặc định Mock; chỉ khi LLM_PROVIDER=gemini mới tạo client thật.
 */
@Module({
  imports: [DbModule],
  providers: [
    AiSwitch,
    {
      provide: BudgetLedger,
      inject: [ENV, PG_POOL],
      useFactory: (env: Env, pool: Pool) =>
        new BudgetLedger({
          dailyTokenBudget: env.LLM_DAILY_TOKEN_BUDGET,
          usage: new PgUsageStore(pool),
        }),
    },
    {
      provide: LLM_CLIENT,
      inject: [ENV, LOGGER, PG_POOL, MetricsService, BudgetLedger],
      useFactory: (
        env: Env,
        logger: Logger,
        pool: Pool,
        metrics: MetricsService,
        ledger: BudgetLedger,
      ) => {
        const provider: LlmProvider =
          env.LLM_PROVIDER === "gemini"
            ? new GeminiLlmProvider(geminiClient(env).models, env.LLM_MODEL)
            : new MockLlmProvider();
        return new ResilientLlmClient(
          provider,
          executor(env, logger, pool, metrics, ledger, provider.name, provider.model),
          {
            defaultMaxOutputTokens: env.LLM_MAX_OUTPUT_TOKENS,
            maxInputChars: env.LLM_MAX_INPUT_CHARS,
            logger,
            onMasked: (counts) => metrics.ai.countMasked(counts),
          },
        );
      },
    },
    {
      provide: EMBEDDER,
      inject: [ENV, LOGGER, PG_POOL, MetricsService, BudgetLedger],
      useFactory: (
        env: Env,
        logger: Logger,
        pool: Pool,
        metrics: MetricsService,
        ledger: BudgetLedger,
      ) => {
        const backend: EmbeddingBackend = env.EMBEDDING_FIXTURE_PATH
          ? new FixtureEmbeddingBackend(
              loadEmbeddingFixture(env.EMBEDDING_FIXTURE_PATH, env.EMBEDDING_DIM),
            )
          : env.LLM_PROVIDER === "gemini"
            ? new GeminiEmbeddingBackend(
                geminiClient(env).models,
                env.EMBEDDING_MODEL,
                env.EMBEDDING_DIM,
              )
            : new MockEmbeddingBackend(env.EMBEDDING_DIM);
        return new ResilientEmbedder(
          backend,
          executor(env, logger, pool, metrics, ledger, backend.name, backend.model),
          env.EMBEDDING_DIM,
          { maxBatch: env.EMBED_MAX_BATCH, maxInputChars: env.EMBED_MAX_INPUT_CHARS },
          (counts) => metrics.ai.countMasked(counts),
        );
      },
    },
  ],
  exports: [AiSwitch, LLM_CLIENT, EMBEDDER],
})
export class AiCoreModule {}
