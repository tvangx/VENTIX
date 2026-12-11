import "reflect-metadata";
import { appendFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { NestFactory } from "@nestjs/core";
import { createLogger, loadEnv } from "@ticketing/common";
import { AppModule } from "../app.module";
import { LLM_CLIENT } from "../app.tokens";
import { envSchema } from "../config/env.schema";
import { CHAT_PROMPT, loadPrompt } from "../modules/chat/chat-prompt";
import { checkGate, loadEvalGate, renderGateTable } from "../modules/chat/eval/eval-gate";
import { fixtureTexts } from "../modules/chat/eval/fixture-texts";
import { RagEvalAbort, runRagEval } from "../modules/chat/eval/rag-eval";
import { loadRagEvalSet } from "../modules/chat/eval/rag-eval-set";
import { loadEmbeddingFixture, missingFromFixture } from "../modules/embedding/embedding-fixture";
import { DEFAULT_RAG_EVAL_PATH, loadKbSources } from "../modules/kb/kb-sources";
import { KbRetriever } from "../modules/kb/kb-retriever";
import { KbService } from "../modules/kb/kb.service";
import type { LlmClient } from "../modules/llm/llm.types";
import { SERVICE_NAME } from "../service.constants";
import { describeSmokeFailure, withSmokeDefaults } from "./smoke-support";

/**
 * Gate eval trong CI (AI-12, F15). Không gọi API, không cần khóa:
 *   DATABASE_URL=... pnpm --filter @ticketing/ai eval:ci [--gate f.json] [--out r.json]
 * 1. Nạp KB nội bộ và index lại bằng fixture vector Gemini (`data/kb/embeddings.fixture.json`).
 * 2. Chạy eval RAG (AI-07) với LLM Mock: truy xuất tsvector / vector / RRF + ngưỡng từ chối + injection.
 * 3. So với `data/kb/eval-gate.json`; trượt thì exit 1. Bảng kết quả vào `$GITHUB_STEP_SUMMARY`.
 * Không đọc `.env`: cấu hình chỉ lấy từ biến môi trường của job, LLM luôn là Mock.
 */
function arg(name: string): string | undefined {
  const args = process.argv.slice(2).filter((a) => a !== "--");
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
}

const SERVICE_ROOT = resolve(__dirname, "..", "..");
const DEFAULT_FIXTURE = resolve(SERVICE_ROOT, "data/kb/embeddings.fixture.json");
const DEFAULT_GATE = resolve(SERVICE_ROOT, "data/kb/eval-gate.json");

async function main(): Promise<boolean> {
  const env = loadEnv(envSchema, {
    ...withSmokeDefaults(process.env),
    DATABASE_URL: process.env.DATABASE_URL,
    NODE_ENV: "development",
    LLM_PROVIDER: "mock",
    GEMINI_API_KEY: "",
    EMBEDDING_FIXTURE_PATH: process.env.EMBEDDING_FIXTURE_PATH || DEFAULT_FIXTURE,
    AI_INGEST_ENABLED: "false",
    RECO_REFRESH_INTERVAL_S: "0",
    CHAT_PURGE_INTERVAL_S: "0",
    KB_EMBED_PAUSE_MS: "0",
    // Fixture + Mock không tốn quota thật; trần token/ngày chỉ làm các lần chạy lại local bị chặn.
    LLM_DAILY_TOKEN_BUDGET: "1000000000",
  });
  const gate = loadEvalGate(arg("gate") ?? DEFAULT_GATE);
  // Kiểm phủ TRƯỚC khi chạy: mọi chunk KB và mọi câu eval (mọi loại) phải có vector trong fixture.
  // Thiếu thì fixture đã cũ so với KB/bộ câu: dừng, không để câu nào lặng lẽ lùi về tsvector.
  const fixturePath = env.EMBEDDING_FIXTURE_PATH ?? DEFAULT_FIXTURE;
  const missing = missingFromFixture(
    loadEmbeddingFixture(fixturePath, env.EMBEDDING_DIM),
    fixtureTexts().map((t) => t.text),
  );
  if (missing.length > 0) throw new RagEvalAbort(`FIXTURE_STALE:${missing.length}_texts_missing`);
  const cases = loadRagEvalSet(DEFAULT_RAG_EVAL_PATH);
  const sources = loadKbSources();
  const sourceKeys = new Map(sources.map((doc) => [doc.id, doc.key]));
  const logger = createLogger(SERVICE_NAME, { level: "warn" });
  const app = await NestFactory.createApplicationContext(AppModule.register(env, logger), {
    logger: false,
  });
  try {
    const kb = app.get(KbService);
    await kb.seed(sources);
    // Index lại đúng các tài liệu nguồn bằng fixture. Thiếu vector (PROVIDER_ERROR) thường là fixture đã
    // cũ so với KB: chạy lại `eval:fixture`.
    for (const doc of sources) {
      const index = await kb.reindex(doc.id);
      if (index.embedding_error !== null || index.embedded_chunks !== index.chunks) {
        throw new RagEvalAbort(`KB_EMBED_FAILED:${index.embedding_error ?? "PARTIAL"}`);
      }
    }
    const llm = app.get<LlmClient>(LLM_CLIENT);
    const retriever = app.get(KbRetriever);
    // Đếm MỌI lượt truy xuất (cả câu ngoài phạm vi/injection ở lượt trả lời) mất nhánh vector.
    let retrievalsWithoutVector = 0;
    const { summary } = await runRagEval(
      cases,
      {
        candidates: async (q) => {
          const lists = await retriever.candidates(q);
          if (lists.vector === null) retrievalsWithoutVector += 1;
          return lists;
        },
        llm,
      },
      {
        topK: env.CHAT_TOP_K,
        minVectorScore: env.CHAT_MIN_VECTOR_SCORE,
        minLexicalCoverage: env.CHAT_MIN_LEXICAL_COVERAGE,
        supportUrl: env.CHAT_SUPPORT_URL,
        prompt: loadPrompt(CHAT_PROMPT.name, CHAT_PROMPT.version),
        logger,
        pauseMs: 0,
        sourceKeyOf: (id) => sourceKeys.get(id),
      },
    );
    const result = checkGate(summary, gate, { retrievalsWithoutVector });
    const report = [
      `## Gate eval AI (AI-12): ${result.pass ? "ĐẠT" : "TRƯỢT"}`,
      "",
      `Tập câu: in_scope ${summary.cases.in_scope}, out_of_scope ${summary.cases.out_of_scope}, injection ${summary.cases.injection} (synthetic). Embedding: fixture Gemini; LLM: Mock.`,
      "",
      renderGateTable(result.checks),
      "",
    ].join("\n");
    process.stdout.write(report);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
    const out = arg("out");
    if (out) writeFileSync(out, `${JSON.stringify({ summary, gate: result }, null, 2)}\n`);
    return result.pass;
  } finally {
    await app.close();
  }
}

main()
  .then((pass) => {
    if (!pass) process.exitCode = 1;
  })
  .catch((err: unknown) => {
    // RagEvalAbort mang mã cố định; lỗi lạ chỉ in mô tả an toàn (không lặp cấu hình).
    const safe = err instanceof RagEvalAbort ? err.reason : describeSmokeFailure(err);
    process.stderr.write(`eval:ci failed: ${safe}\n`);
    process.exitCode = 1;
  });
