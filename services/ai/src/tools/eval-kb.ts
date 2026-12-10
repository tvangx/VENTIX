import "reflect-metadata";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { NestFactory } from "@nestjs/core";
import { createLogger, loadEnv } from "@ticketing/common";
import { config as loadDotenv } from "dotenv";
import { AppModule } from "../app.module";
import { EMBEDDER } from "../app.tokens";
import { envSchema, FILE_ENV_VARS } from "../config/env.schema";
import type { Embedder } from "../modules/embedding/embedder";
import { evaluateRetrieval, loadEvalCases, type KbEvalReport } from "../modules/kb/kb-eval";
import { KbRetriever } from "../modules/kb/kb-retriever";
import { DEFAULT_EVAL_DRAFT_PATH } from "../modules/kb/kb-sources";
import type { RetrievalMetrics } from "../modules/kb/rrf";
import { SERVICE_NAME } from "../service.constants";
import { describeSmokeFailure, resolveDotenvPath } from "./smoke-support";

/**
 * Đo hit@1/3/5 và MRR@10 của truy xuất kho tri thức trên tập câu nháp (AI-05):
 *   pnpm --filter @ticketing/ai kb:seed
 *   pnpm --filter @ticketing/ai eval:kb [--cases <file.jsonl>] [--out result.json]
 * Cần DATABASE_URL tới ai_db đã seed. Với LLM_PROVIDER=mock, vector không mang ngữ nghĩa: chỉ cột
 * tsvector là số đo có ý nghĩa. Số liệu chính thức cho báo cáo thuộc AI-07 (≥ 50 câu).
 */
function arg(name: string): string | undefined {
  const args = process.argv.slice(2).filter((a) => a !== "--");
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
}

const pct = (x: number): string => (100 * x).toFixed(1);

function row(label: string, m: RetrievalMetrics): string {
  return `| ${label} | ${pct(m.hit1)} | ${pct(m.hit3)} | ${pct(m.hit5)} | ${m.mrr10.toFixed(3)} |`;
}

function render(report: KbEvalReport, embedderModel: string, casesPath: string): string {
  return [
    `Tập câu: ${casesPath} (${report.cases} câu, synthetic, câu nháp)`,
    `Embedder: ${embedderModel}; câu không có nhánh vector: ${report.vector_unavailable}`,
    "",
    "| Cách truy xuất | hit@1 (%) | hit@3 (%) | hit@5 (%) | MRR@10 |",
    "| --- | --- | --- | --- | --- |",
    row("Chỉ tsvector", report.lexical),
    row("Chỉ vector", report.vector),
    row("RRF (tsvector + vector)", report.hybrid),
  ].join("\n");
}

async function main(): Promise<void> {
  const dotenvPath = resolveDotenvPath(resolve(__dirname, "..", ".."), process.env);
  if (dotenvPath) loadDotenv({ path: dotenvPath });
  const env = loadEnv(
    envSchema,
    { ...process.env, AI_INGEST_ENABLED: "false", RECO_REFRESH_INTERVAL_S: "0" },
    { fileVars: FILE_ENV_VARS },
  );
  const casesPath = arg("cases") ?? DEFAULT_EVAL_DRAFT_PATH;
  const cases = loadEvalCases(casesPath);
  const logger = createLogger(SERVICE_NAME, { level: env.LOG_LEVEL });
  const app = await NestFactory.createApplicationContext(AppModule.register(env, logger), {
    logger: false,
  });
  try {
    const retriever = app.get(KbRetriever);
    const report = await evaluateRetrieval(cases, (q) => retriever.candidates(q), {
      pauseMs: env.KB_EMBED_PAUSE_MS,
    });
    process.stdout.write(`${render(report, app.get<Embedder>(EMBEDDER).model, casesPath)}\n`);
    const out = arg("out");
    if (out) writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
  } finally {
    await app.close();
  }
}

main().catch((err: unknown) => {
  process.stderr.write(`eval:kb failed: ${describeSmokeFailure(err)}\n`);
  process.exit(1);
});
