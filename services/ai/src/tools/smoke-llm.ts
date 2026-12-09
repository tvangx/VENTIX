import "reflect-metadata";
import "dotenv/config";
import { GoogleGenAI } from "@google/genai";
import { createLogger, loadEnv } from "@ticketing/common";
import { FILE_ENV_VARS, envSchema } from "../config/env.schema";
import { GeminiEmbeddingBackend, ResilientEmbedder } from "../modules/embedding/embedder";
import { CircuitBreaker } from "../modules/llm/circuit-breaker";
import { ResilientLlmClient } from "../modules/llm/llm-client";
import { GeminiLlmProvider } from "../modules/llm/providers/gemini.provider";
import { ResilientExecutor } from "../modules/llm/resilient-executor";
import { InMemoryUsageStore } from "../modules/llm/usage-store";

/**
 * Kiểm tra khóa Gemini THẬT bằng một lượt LLM + một lượt embedding (Tuấn tự chạy; agent không chạy).
 * Câu hỏi cố định, không có PII. Chỉ in model, token, độ trễ, số chiều; không in khóa, prompt, câu trả lời.
 * Không ghi DB (usage trong bộ nhớ). Dùng: LLM_PROVIDER=gemini GEMINI_API_KEY_FILE=... pnpm --filter @ticketing/ai smoke:llm
 */
async function main(): Promise<void> {
  const env = loadEnv(envSchema, process.env, { fileVars: FILE_ENV_VARS });
  if (env.LLM_PROVIDER !== "gemini") throw new Error("smoke:llm requires LLM_PROVIDER=gemini");
  const logger = createLogger("ai-smoke", { level: "warn" });
  const sdk = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
  const executorFor = (provider: string, model: string) =>
    new ResilientExecutor({
      provider,
      model,
      timeoutMs: env.LLM_TIMEOUT_MS,
      dailyTokenBudget: env.LLM_DAILY_TOKEN_BUDGET,
      breaker: new CircuitBreaker({ failureThreshold: 1, cooldownMs: 60_000 }),
      usage: new InMemoryUsageStore(),
      logger,
      retry: { maxRetries: 0, baseDelayMs: 250, maxDelayMs: 250 },
    });

  const llm = new ResilientLlmClient(
    new GeminiLlmProvider(sdk.models, env.LLM_MODEL),
    executorFor("gemini", env.LLM_MODEL),
    { defaultMaxOutputTokens: 64, maxInputChars: env.LLM_MAX_INPUT_CHARS, logger },
  );
  const answer = await llm.generate({
    purpose: "smoke",
    system: "Trả lời đúng một từ.",
    prompt: "Thủ đô của Việt Nam là gì?",
  });

  const embedder = new ResilientEmbedder(
    new GeminiEmbeddingBackend(sdk.models, env.EMBEDDING_MODEL, env.EMBEDDING_DIM),
    executorFor("gemini", env.EMBEDDING_MODEL),
    env.EMBEDDING_DIM,
    { maxBatch: env.EMBED_MAX_BATCH, maxInputChars: env.EMBED_MAX_INPUT_CHARS },
  );
  const [vector] = await embedder.embed(["chính sách hoàn tiền vé"], "smoke");

  process.stdout.write(
    `${JSON.stringify({
      llm: {
        model: answer.model,
        input_tokens: answer.inputTokens,
        output_tokens: answer.outputTokens,
        latency_ms: answer.latencyMs,
        answer_chars: answer.text.length,
      },
      embedding: { model: embedder.model, dim: vector?.length ?? 0 },
    })}\n`,
  );
}

main().catch((err: unknown) => {
  const reason =
    err && typeof err === "object" && "reason" in err ? String(err.reason) : "UNEXPECTED";
  // Không in err.message: có thể lặp lại cấu hình; chỉ in mã lý do.
  process.stderr.write(`smoke:llm failed: ${reason}\n`);
  process.exit(1);
});
