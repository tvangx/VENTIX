import "reflect-metadata";
import { writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { NestFactory } from "@nestjs/core";
import { createLogger, loadEnv } from "@ticketing/common";
import { config as loadDotenv } from "dotenv";
import type { Pool } from "pg";
import { AppModule } from "../app.module";
import { LLM_CLIENT, PG_POOL } from "../app.tokens";
import { envSchema, FILE_ENV_VARS } from "../config/env.schema";
import type { LlmClient } from "../modules/llm/llm.types";
import {
  compareFilters,
  DEFAULT_SEARCH_EVAL_PATH,
  type FieldGroup,
  type FilterMatchSummary,
  loadSearchEvalCases,
  percentile,
  summarizeMatches,
} from "../modules/search/search-eval";
import { keywordFilters, type SearchFilters } from "../modules/search/search-filters";
import { categorySource } from "../modules/search/search.module";
import { type ParsedSearch, SearchService } from "../modules/search/search.service";
import { SERVICE_NAME } from "../service.constants";
import { describeSmokeFailure, resolveDotenvPath, withSmokeDefaults } from "./smoke-support";

/**
 * Đo độ khớp bộ lọc của tìm kiếm ngôn ngữ tự nhiên (AI-13) trên bộ câu tổng hợp, so với baseline
 * tìm từ khóa (chính là đường dự phòng). Chạy tuần tự có nghỉ để không vượt quota bậc miễn phí:
 *   LLM_PROVIDER=gemini pnpm --filter @ticketing/ai eval:search -- --out r.json [--pause-ms 4000]
 * Cần DATABASE_URL tới ai_db (bảng `categories`, `llm_usage`). Với LLM_PROVIDER=mock mọi câu đều
 * rơi về tìm từ khóa (Mock không trả JSON): chỉ dùng để kiểm công cụ, không phải số đo.
 */
function arg(name: string): string | undefined {
  const args = process.argv.slice(2).filter((a) => a !== "--");
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const pct = (x: number): string => (100 * x).toFixed(1);

interface EvalRow {
  id: string;
  query: string;
  tags: string[];
  expected: SearchFilters;
  system: Omit<ParsedSearch, "model" | "prompt_version"> & { match: Record<FieldGroup, boolean> };
  baseline: { filters: SearchFilters; match: Record<FieldGroup, boolean> };
}

function tableRow(label: string, s: FilterMatchSummary): string {
  const f = s.fields;
  return `| ${label} | ${pct(f.q)} | ${pct(f.category)} | ${pct(f.dates)} | ${pct(f.prices)} | ${pct(s.exact)} |`;
}

async function main(): Promise<void> {
  const dotenvPath = resolveDotenvPath(resolve(__dirname, "..", ".."), process.env);
  if (dotenvPath) loadDotenv({ path: dotenvPath });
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
  const casesPath = arg("cases") ?? DEFAULT_SEARCH_EVAL_PATH;
  const pauseMs = Number(arg("pause-ms") ?? 4000);
  const cases = loadSearchEvalCases(casesPath);
  const logger = createLogger(SERVICE_NAME, { level: "warn" });
  const app = await NestFactory.createApplicationContext(AppModule.register(env, logger), {
    logger: false,
  });
  try {
    const service = app.get(SearchService);
    const categories = await categorySource(app.get<Pool>(PG_POOL)).categories();
    const rows: EvalRow[] = [];
    let modelName: string | null = null;
    let promptVersion: string | null = null;
    for (const [i, c] of cases.entries()) {
      if (i > 0 && pauseMs > 0) await sleep(pauseMs);
      // 10:00 giờ Việt Nam của ngày tham chiếu.
      const now = new Date(`${c.today}T03:00:00Z`);
      const parsed = await service.parse(c.query, now, categories);
      modelName = parsed.model ?? modelName;
      promptVersion = parsed.prompt_version ?? promptVersion;
      const baseline = keywordFilters(c.query, categories);
      rows.push({
        id: c.id,
        query: c.query,
        tags: c.tags,
        expected: c.expected,
        system: {
          mode: parsed.mode,
          reason: parsed.reason,
          filters: parsed.filters,
          usage: parsed.usage,
          match: compareFilters(c.expected, parsed.filters),
        },
        baseline: { filters: baseline, match: compareFilters(c.expected, baseline) },
      });
      process.stderr.write(`${c.id} ${parsed.mode}${parsed.reason ? ` ${parsed.reason}` : ""}\n`);
    }

    const system = summarizeMatches(rows.map((r) => r.system.match));
    const llmOnly = summarizeMatches(
      rows.filter((r) => r.system.mode === "LLM").map((r) => r.system.match),
    );
    const baseline = summarizeMatches(rows.map((r) => r.baseline.match));
    const fallbackReasons: Record<string, number> = {};
    for (const r of rows) {
      if (r.system.mode === "KEYWORD") {
        const key = r.system.reason ?? "UNKNOWN";
        fallbackReasons[key] = (fallbackReasons[key] ?? 0) + 1;
      }
    }
    const usages = rows.flatMap((r) => (r.system.usage ? [r.system.usage] : []));
    const latencies = usages.map((u) => u.latency_ms);
    const report = {
      generated_at: new Date().toISOString(),
      cases_path: relative(process.cwd(), casesPath).replace(/\\/g, "/"),
      synthetic: true,
      llm_provider: env.LLM_PROVIDER,
      model: modelName ?? app.get<LlmClient>(LLM_CLIENT).model,
      prompt_version: promptVersion,
      pause_ms: pauseMs,
      summary: {
        system,
        llm_only: llmOnly,
        baseline,
        fallback: { count: rows.length - llmOnly.cases, reasons: fallbackReasons },
        llm_latency_ms: { p50: percentile(latencies, 0.5), p95: percentile(latencies, 0.95) },
        tokens: {
          calls: usages.length,
          input_total: usages.reduce((s, u) => s + u.input_tokens, 0),
          output_total: usages.reduce((s, u) => s + u.output_tokens, 0),
        },
      },
      rows,
    };

    const s = report.summary;
    process.stdout.write(
      [
        `Bộ câu: ${report.cases_path} (${cases.length} câu, synthetic)`,
        `LLM: ${report.llm_provider} ${report.model}; prompt ${report.prompt_version ?? "-"}`,
        "",
        "| Cách tách | q (%) | Thể loại (%) | Khoảng ngày (%) | Khoảng giá (%) | Khớp toàn bộ (%) |",
        "| --- | --- | --- | --- | --- | --- |",
        tableRow("Hệ thống (LLM + dự phòng)", s.system),
        tableRow(`Chỉ các câu LLM hợp lệ (${s.llm_only.cases})`, s.llm_only),
        tableRow("Baseline tìm từ khóa", s.baseline),
        "",
        `Dự phòng: ${s.fallback.count} câu ${JSON.stringify(s.fallback.reasons)}`,
        `Độ trễ LLM p50/p95 (ms): ${s.llm_latency_ms.p50 ?? "-"} / ${s.llm_latency_ms.p95 ?? "-"}`,
        `Token: ${s.tokens.calls} lượt, vào ${s.tokens.input_total}, ra ${s.tokens.output_total}`,
      ].join("\n") + "\n",
    );
    const out = arg("out");
    if (out) writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
  } finally {
    await app.close();
  }
}

main().catch((err: unknown) => {
  process.stderr.write(`eval:search failed: ${describeSmokeFailure(err)}\n`);
  process.exit(1);
});
