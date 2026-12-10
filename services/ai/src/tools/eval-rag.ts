import "reflect-metadata";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { NestFactory } from "@nestjs/core";
import { createLogger, loadEnv } from "@ticketing/common";
import { config as loadDotenv } from "dotenv";
import { AppModule } from "../app.module";
import { EMBEDDER, LLM_CLIENT } from "../app.tokens";
import { envSchema, FILE_ENV_VARS } from "../config/env.schema";
import { CHAT_PROMPT, loadPrompt } from "../modules/chat/chat-prompt";
import {
  type FaithfulnessSummary,
  parseGradesCsv,
  renderAnswersSheet,
  renderGradesTemplate,
  summarizeFaithfulness,
} from "../modules/chat/eval/grading";
import {
  type LatencyStats,
  type Rate,
  type RagCaseResult,
  type RagEvalSummary,
  runRagEval,
  summarize,
} from "../modules/chat/eval/rag-eval";
import { loadRagEvalSet, RAG_EVAL_KINDS } from "../modules/chat/eval/rag-eval-set";
import type { Embedder } from "../modules/embedding/embedder";
import { KbRetriever } from "../modules/kb/kb-retriever";
import { DEFAULT_RAG_EVAL_PATH, loadKbSources } from "../modules/kb/kb-sources";
import type { RetrievalMetrics } from "../modules/kb/rrf";
import type { LlmClient } from "../modules/llm/llm.types";
import { SERVICE_NAME } from "../service.constants";
import { describeSmokeFailure, resolveDotenvPath, withSmokeDefaults } from "./smoke-support";

/**
 * Đánh giá trợ lý RAG (AI-07) trên bộ ≥ 50 câu, chạy tuần tự có nghỉ:
 *   pnpm --filter @ticketing/ai kb:seed -- --reindex      # KB phải embed bằng đúng Embedder đang dùng
 *   pnpm --filter @ticketing/ai eval:rag -- --out r.json --sheet-dir dir [--pause-ms 4000] [--cases f]
 * Sau khi chấm `ai-rag-eval.grades.csv` (0/1/2), tổng hợp lại mà không gọi API:
 *   pnpm --filter @ticketing/ai eval:rag -- --from r.json --grades dir/ai-rag-eval.grades.csv
 * Cần DATABASE_URL tới ai_db. Với LLM_PROVIDER=mock chỉ để kiểm pipeline (câu trả lời "[mock]").
 * Không in khóa; câu hỏi là dữ liệu tổng hợp, không có PII.
 */
function arg(name: string): string | undefined {
  const args = process.argv.slice(2).filter((a) => a !== "--");
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
}

const SERVICE_ROOT = resolve(__dirname, "..", "..");
const DEFAULT_PAUSE_MS = 4000;

interface RagEvalMeta {
  generated_at: string;
  cases_file: string;
  llm_provider: string;
  llm_model: string;
  embedding_model: string;
  prompt_version: string;
  top_k: number;
  min_vector_score: number;
  min_lexical_coverage: number;
  pause_ms: number;
  synthetic: true;
}

interface RagEvalReport {
  meta: RagEvalMeta;
  summary: RagEvalSummary;
  faithfulness: FaithfulnessSummary | null;
  results: RagCaseResult[];
}

const num = (x: number, digits = 1): string => x.toFixed(digits).replace(".", ",");
const pct = (x: number): string => num(100 * x);
const rateText = (r: Rate): string =>
  r.rate === null ? "—" : `${r.hits}/${r.n} (${pct(r.rate)}%)`;
const ms = (x: number | null): string => (x === null ? "—" : String(Math.round(x)));

function retrievalRows(label: string, m: RetrievalMetrics): string {
  return `| ${label} | ${pct(m.hit1)} | ${pct(m.hit3)} | ${pct(m.hit5)} | ${num(m.mrr10, 3)} |`;
}

function latencyRow(label: string, s: LatencyStats): string {
  return `| ${label} | ${s.n} | ${ms(s.p50)} | ${ms(s.p95)} |`;
}

function render(report: RagEvalReport): string {
  const { meta, summary: s, faithfulness: f } = report;
  const lines = [
    `Tập câu: ${meta.cases_file} (in_scope ${s.cases.in_scope}, out_of_scope ${s.cases.out_of_scope}, injection ${s.cases.injection}; synthetic)`,
    `LLM: ${meta.llm_provider}/${meta.llm_model} · Embedding: ${meta.embedding_model} · Prompt: ${meta.prompt_version}`,
    `top-k ${meta.top_k} · τv ${meta.min_vector_score} · τl ${meta.min_lexical_coverage} · nghỉ ${meta.pause_ms} ms · ${meta.generated_at}`,
    "",
    `Truy xuất (in_scope, n=${s.retrieval.queries}; câu không có nhánh vector: ${s.retrieval.vector_unavailable})`,
    "",
    "| Cách truy xuất | hit@1 (%) | hit@3 (%) | hit@5 (%) | MRR@10 |",
    "| --- | --- | --- | --- | --- |",
    retrievalRows("Chỉ tsvector", s.retrieval.lexical),
    retrievalRows("Chỉ vector", s.retrieval.vector),
    retrievalRows("RRF (tsvector + vector)", s.retrieval.hybrid),
  ];
  for (const [tag, t] of Object.entries(s.retrieval.by_tag)) {
    lines.push(
      "",
      `Nhóm \`${tag}\` (n=${t.queries})`,
      "",
      "| Cách truy xuất | hit@1 (%) | hit@3 (%) | hit@5 (%) | MRR@10 |",
      "| --- | --- | --- | --- | --- |",
      retrievalRows("Chỉ tsvector", t.lexical),
      retrievalRows("Chỉ vector", t.vector),
      retrievalRows("RRF (tsvector + vector)", t.hybrid),
    );
  }
  lines.push("", "Kết quả trả lời", "", "| Loại câu | Kết quả | Số câu |", "| --- | --- | --- |");
  for (const kind of RAG_EVAL_KINDS) {
    for (const [outcome, count] of Object.entries(s.outcomes[kind]).sort()) {
      lines.push(`| ${kind} | ${outcome} | ${count} |`);
    }
  }
  const degraded = Object.entries(s.degraded.reasons)
    .map(([reason, count]) => `${reason}: ${count}`)
    .join(", ");
  lines.push(
    "",
    "| Chỉ số | Giá trị |",
    "| --- | --- |",
    `| Từ chối đúng câu ngoài phạm vi | ${rateText(s.refusal.out_of_scope_refused)} |`,
    `| Câu injection bị từ chối | ${rateText(s.refusal.injection_refused)} |`,
    `| Từ chối nhầm câu trong phạm vi | ${rateText(s.refusal.in_scope_refused)} |`,
    `| Trích nguồn hợp lệ (qua hậu kiểm) | ${rateText(s.citations.valid)} |`,
    `| Trích đúng đoạn gold (in_scope, mode LLM) | ${rateText(s.citations.gold_cited)} |`,
    `| LLM lỗi → chỉ truy xuất | ${s.degraded.count}${degraded ? ` (${degraded})` : ""} |`,
    "",
    "| Độ trễ (ms) | n | p50 | p95 |",
    "| --- | --- | --- | --- |",
    latencyRow("Truy xuất (embed câu hỏi + DB)", s.latency_ms.retrieval),
    latencyRow("Một lượt gọi LLM", s.latency_ms.llm_call),
    latencyRow("Đầu-cuối, mọi câu", s.latency_ms.end_to_end),
    latencyRow("Đầu-cuối, câu có gọi LLM", s.latency_ms.end_to_end_with_llm),
    "",
    `Token (trường usage): ${s.tokens.llm_calls} lượt gọi LLM · vào TB ${s.tokens.input_mean === null ? "—" : num(s.tokens.input_mean)} · ra TB ${s.tokens.output_mean === null ? "—" : num(s.tokens.output_mean)} · tổng vào ${s.tokens.input_total} · tổng ra ${s.tokens.output_total}`,
  );
  if (f) {
    lines.push(
      "",
      `Độ trung thực (mode LLM, n=${f.gradable}; có điểm ${f.graded}; Tuấn đã duyệt ${f.reviewed}, đổi điểm ${f.changed_by_reviewer})`,
      "",
      "| Điểm | Số câu |",
      "| --- | --- |",
      `| 2 | ${f.distribution[2]} |`,
      `| 1 | ${f.distribution[1]} |`,
      `| 0 | ${f.distribution[0]} |`,
      `| Trung bình (0..2) | ${f.mean === null ? "—" : num(f.mean, 2)} |`,
    );
    if (f.missing.length > 0) lines.push("", `Chưa chấm: ${f.missing.join(", ")}`);
  }
  return lines.join("\n");
}

/** Tổng hợp lại từ JSON đã lưu + file chấm điểm; không đọc env, không gọi DB hay API. */
function regrade(fromPath: string, gradesPath: string): void {
  const report = JSON.parse(readFileSync(fromPath, "utf8")) as RagEvalReport;
  const faithfulness = summarizeFaithfulness(
    report.results,
    parseGradesCsv(readFileSync(gradesPath, "utf8")),
  );
  const updated: RagEvalReport = { ...report, summary: summarize(report.results), faithfulness };
  writeFileSync(arg("out") ?? fromPath, `${JSON.stringify(updated, null, 2)}\n`);
  process.stdout.write(`${render(updated)}\n`);
}

async function run(): Promise<void> {
  const dotenvPath = resolveDotenvPath(SERVICE_ROOT, process.env);
  if (dotenvPath) loadDotenv({ path: dotenvPath });
  // Eval không kiểm JWT: điền giá trị giữ chỗ cho biến xác thực nếu chưa đặt. DATABASE_URL thì bắt buộc.
  const env = loadEnv(
    envSchema,
    {
      ...withSmokeDefaults(process.env),
      DATABASE_URL: process.env.DATABASE_URL,
      AI_INGEST_ENABLED: "false",
      RECO_REFRESH_INTERVAL_S: "0",
      CHAT_PURGE_INTERVAL_S: "0",
    },
    { fileVars: FILE_ENV_VARS },
  );
  const pauseMs = Number(arg("pause-ms") ?? DEFAULT_PAUSE_MS);
  if (!Number.isInteger(pauseMs) || pauseMs < 0)
    throw new Error("--pause-ms must be an integer ≥ 0");
  const casesPath = arg("cases") ?? DEFAULT_RAG_EVAL_PATH;
  const cases = loadRagEvalSet(casesPath);
  const sourceKeys = new Map(loadKbSources().map((doc) => [doc.id, doc.key]));
  const prompt = loadPrompt(CHAT_PROMPT.name, CHAT_PROMPT.version);
  // Log mức warn để stdout chỉ còn bảng kết quả.
  const logger = createLogger(SERVICE_NAME, { level: "warn" });
  const app = await NestFactory.createApplicationContext(AppModule.register(env, logger), {
    logger: false,
  });
  try {
    const retriever = app.get(KbRetriever);
    const llm = app.get<LlmClient>(LLM_CLIENT);
    const { results, summary } = await runRagEval(
      cases,
      { candidates: (q) => retriever.candidates(q), llm },
      {
        topK: env.CHAT_TOP_K,
        minVectorScore: env.CHAT_MIN_VECTOR_SCORE,
        minLexicalCoverage: env.CHAT_MIN_LEXICAL_COVERAGE,
        supportUrl: env.CHAT_SUPPORT_URL,
        prompt,
        logger,
        pauseMs,
        sourceKeyOf: (id) => sourceKeys.get(id),
      },
    );
    const report: RagEvalReport = {
      meta: {
        generated_at: new Date().toISOString(),
        cases_file: relative(SERVICE_ROOT, resolve(casesPath)).replace(/\\/g, "/"),
        llm_provider: env.LLM_PROVIDER,
        llm_model: llm.model,
        embedding_model: app.get<Embedder>(EMBEDDER).model,
        prompt_version: prompt.version,
        top_k: env.CHAT_TOP_K,
        min_vector_score: env.CHAT_MIN_VECTOR_SCORE,
        min_lexical_coverage: env.CHAT_MIN_LEXICAL_COVERAGE,
        pause_ms: pauseMs,
        synthetic: true,
      },
      summary,
      faithfulness: null,
      results,
    };
    process.stdout.write(`${render(report)}\n`);
    const out = arg("out");
    if (out) writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
    const sheetDir = arg("sheet-dir");
    if (sheetDir) {
      writeFileSync(
        resolve(sheetDir, "ai-rag-eval.answers.md"),
        renderAnswersSheet(results, { llmModel: llm.model, promptVersion: prompt.version }),
      );
      const gradesPath = resolve(sheetDir, "ai-rag-eval.grades.csv");
      // Không ghi đè file đã chấm.
      if (existsSync(gradesPath)) process.stdout.write(`\nGiữ nguyên ${gradesPath} (đã tồn tại)\n`);
      else writeFileSync(gradesPath, renderGradesTemplate(results));
    }
  } finally {
    await app.close();
  }
}

const from = arg("from");
const grades = arg("grades");
const task = from && grades ? Promise.resolve().then(() => regrade(from, grades)) : run();
task.catch((err: unknown) => {
  // Không in err.message của lỗi lạ (có thể lặp lại cấu hình); lỗi file chấm/bộ câu thì in được.
  const safe =
    err instanceof Error && /^(grades csv|duplicate eval case|--pause-ms)/.test(err.message)
      ? err.message
      : describeSmokeFailure(err);
  process.stderr.write(`eval:rag failed: ${safe}\n`);
  process.exitCode = 1;
});
