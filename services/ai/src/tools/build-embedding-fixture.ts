import "reflect-metadata";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { NestFactory } from "@nestjs/core";
import { createLogger, loadEnv } from "@ticketing/common";
import { config as loadDotenv } from "dotenv";
import { AppModule } from "../app.module";
import { EMBEDDER } from "../app.tokens";
import { envSchema, FILE_ENV_VARS } from "../config/env.schema";
import { loadRagEvalSet } from "../modules/chat/eval/rag-eval-set";
import type { Embedder } from "../modules/embedding/embedder";
import {
  embeddingBackendInput,
  encodeVector,
  type EmbeddingFixtureFile,
  fixtureKey,
} from "../modules/embedding/embedding-fixture";
import { maskPii } from "../modules/guardrail/pii";
import { chunkMarkdown, embeddingText } from "../modules/kb/chunker";
import { DEFAULT_RAG_EVAL_PATH, loadKbSources } from "../modules/kb/kb-sources";
import type { AiPurpose } from "../modules/llm/llm.types";
import { SERVICE_NAME } from "../service.constants";
import { describeSmokeFailure, resolveDotenvPath, withSmokeDefaults } from "./smoke-support";

/**
 * Sinh fixture vector Gemini cho eval trong CI (AI-12), một lần mỗi khi KB hoặc bộ câu eval đổi:
 *   LLM_PROVIDER=gemini EMBED_MAX_BATCH=1 pnpm --filter @ticketing/ai eval:fixture [--pause-ms 1000]
 * Embed đúng văn bản mà kb-indexer và truy xuất câu hỏi gửi đi (chunk KB + câu trong eval-rag.jsonl).
 * Gọi API thật (tốn quota, qua trần token/ngày), cần DATABASE_URL (sổ llm_usage). Không in khóa;
 * văn bản là tài liệu nội bộ và câu hỏi tổng hợp, không có dữ liệu người dùng.
 */
function arg(name: string): string | undefined {
  const args = process.argv.slice(2).filter((a) => a !== "--");
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
}

const SERVICE_ROOT = resolve(__dirname, "..", "..");
export const DEFAULT_FIXTURE_PATH = resolve(SERVICE_ROOT, "data/kb/embeddings.fixture.json");

const sleep = (ms: number): Promise<void> =>
  new Promise((done) => {
    setTimeout(done, ms);
  });

/** Văn bản cần embed, theo thứ tự ổn định, kèm purpose để ghi sổ token đúng loại. */
function textsToEmbed(): { text: string; purpose: AiPurpose }[] {
  const chunks = loadKbSources().flatMap((doc) =>
    chunkMarkdown(doc.content).map((c) => ({
      text: embeddingText(doc.title, c),
      purpose: "kb-index" as const,
    })),
  );
  // ChatService truy xuất bằng câu đã qua maskPii; thêm cả hai dạng (trùng khóa thì bỏ).
  const questions = loadRagEvalSet(DEFAULT_RAG_EVAL_PATH).flatMap((c) => [
    { text: c.question, purpose: "query-embed" as const },
    { text: maskPii(c.question).text, purpose: "query-embed" as const },
  ]);
  return [...chunks, ...questions];
}

async function main(): Promise<void> {
  const dotenvPath = resolveDotenvPath(SERVICE_ROOT, process.env);
  if (dotenvPath) loadDotenv({ path: dotenvPath });
  const env = loadEnv(
    envSchema,
    {
      ...withSmokeDefaults(process.env),
      DATABASE_URL: process.env.DATABASE_URL,
      AI_INGEST_ENABLED: "false",
      RECO_REFRESH_INTERVAL_S: "0",
      CHAT_PURGE_INTERVAL_S: "0",
      EMBEDDING_FIXTURE_PATH: "",
    },
    { fileVars: FILE_ENV_VARS },
  );
  if (env.LLM_PROVIDER !== "gemini") throw new Error("eval:fixture needs LLM_PROVIDER=gemini");
  const pauseMs = Number(arg("pause-ms") ?? 1000);
  if (!Number.isInteger(pauseMs) || pauseMs < 0)
    throw new Error("--pause-ms must be an integer ≥ 0");

  const pending = new Map<string, { text: string; purpose: AiPurpose }>();
  for (const item of textsToEmbed()) {
    const key = fixtureKey(embeddingBackendInput(item.text));
    if (!pending.has(key)) pending.set(key, item);
  }
  const logger = createLogger(SERVICE_NAME, { level: "warn" });
  const app = await NestFactory.createApplicationContext(AppModule.register(env, logger), {
    logger: false,
  });
  try {
    const embedder = app.get<Embedder>(EMBEDDER);
    const vectors: Record<string, string> = {};
    let done = 0;
    // Tuần tự, mỗi lượt một đoạn, nghỉ giữa các lượt: không vượt giới hạn tốc độ bậc miễn phí.
    for (const [key, { text, purpose }] of [...pending.entries()].sort(([a], [b]) =>
      a.localeCompare(b),
    )) {
      if (done > 0 && pauseMs > 0) await sleep(pauseMs);
      const [vector] = await embedder.embed([text], purpose);
      if (!vector) throw new Error("embedder returned no vector");
      vectors[key] = encodeVector(vector);
      done += 1;
      if (done % 20 === 0) process.stdout.write(`embedded ${done}/${pending.size}\n`);
    }
    const fixture: EmbeddingFixtureFile = {
      model: embedder.model,
      dim: embedder.dim,
      generated_at: new Date().toISOString(),
      synthetic_questions: true,
      vectors,
    };
    const out = arg("out") ?? DEFAULT_FIXTURE_PATH;
    writeFileSync(out, `${JSON.stringify(fixture, null, 2)}\n`);
    process.stdout.write(`wrote ${done} vectors (${fixture.model}, ${fixture.dim}d) to ${out}\n`);
  } finally {
    await app.close();
  }
}

main().catch((err: unknown) => {
  const safe =
    err instanceof Error && /^(eval:fixture needs|--pause-ms)/.test(err.message)
      ? err.message
      : describeSmokeFailure(err);
  process.stderr.write(`eval:fixture failed: ${safe}\n`);
  process.exitCode = 1;
});
