import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  evaluateCategories,
  parseCategorySeed,
  type CategoryEvalResult,
} from "../modules/recommend/eval/category-eval";
import { inferCategoryByKeywords } from "../modules/recommend/category";
import { runForYouEval, type ForYouEvalResult } from "../modules/recommend/eval/for-you-eval";
import type { RankingMetrics } from "../modules/recommend/eval/metrics";
import { runOfflineEval, type OfflineEvalReport } from "../modules/recommend/eval/run";
import {
  generateSynthetic,
  SYNTHETIC_SEED,
  type ArtistRecord,
  type PersonaRecord,
} from "../modules/recommend/eval/synthetic";
import {
  buildUciDataset,
  parseUciCsv,
  parseUciRows,
  UCI_FILTER,
  type UciPurchase,
} from "../modules/recommend/eval/uci";
import { readXlsxSheets } from "../modules/recommend/eval/xlsx";
import { DEFAULT_WEIGHTS, type HybridWeights } from "../modules/recommend/scoring";

/**
 * Đánh giá recommender offline (AI-04). Thuần tính toán trong bộ nhớ: không DB, không gọi LLM.
 *   pnpm --filter @ticketing/ai eval:reco --dataset synthetic [--out result.json]
 *   pnpm --filter @ticketing/ai eval:reco --dataset uci --uci-dir data/uci [--out result.json]
 * In bảng markdown ra stdout; `--out` ghi thêm JSON đầy đủ.
 */
const SERVICE_ROOT = resolve(__dirname, "..", "..");
const CATEGORY_SEED_SQL = resolve(
  SERVICE_ROOT,
  "prisma/migrations/20261212090000_ai_categories_seed/migration.sql",
);
/** Seed của baseline Random. */
const RANDOM_SEED = 42;

function arg(name: string): string | undefined {
  const args = process.argv.slice(2).filter((a) => a !== "--");
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
}

const pct = (x: number): string => (100 * x).toFixed(2);
const num = (x: number): string => x.toFixed(4);
const weights = (w: { alpha: number; beta: number; gamma: number }): string =>
  `${w.alpha.toFixed(1)}/${w.beta.toFixed(1)}/${w.gamma.toFixed(1)}`;

function metricRow(label: string, m: RankingMetrics): string {
  return `| ${label} | ${pct(m.hr5)} | ${pct(m.hr10)} | ${pct(m.p5)} | ${pct(m.p10)} | ${pct(m.r5)} | ${pct(m.r10)} | ${num(m.mrr10)} | ${pct(m.coverage10)} |`;
}

const METRIC_HEADER = [
  "| Phương pháp | HR@5 (%) | HR@10 (%) | P@5 (%) | P@10 (%) | R@5 (%) | R@10 (%) | MRR@10 | Coverage@10 (%) |",
  "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
];

function renderReport(report: OfflineEvalReport): string {
  const lines = [
    `## ${report.dataset} (${report.synthetic ? `TỔNG HỢP, seed ${report.seed}` : "dữ liệu thật"})`,
    "",
    `Item: ${report.stats.items} · người dùng: ${report.stats.users} · tương tác: ${report.stats.interactions} · người dùng test: ${report.test[0]?.metrics.users ?? 0} · seed Random: ${RANDOM_SEED}`,
    "",
    "### Test (leave-last-out)",
    "",
    ...METRIC_HEADER,
    ...report.test.map((r) =>
      metricRow(r.weights ? `${r.label} (${weights(r.weights)})` : r.label, r.metrics),
    ),
    "",
    `### Grid α/β/γ trên validation (${report.grid.combos} bộ, ${report.grid.validationUsers} người dùng)`,
    "",
    ...METRIC_HEADER,
    metricRow(
      `Mặc định ${weights(report.grid.defaultWeights.weights)}`,
      report.grid.defaultWeights.metrics,
    ),
    ...report.grid.top.map((r, i) => metricRow(`Top ${i + 1}: ${weights(r.weights)}`, r.metrics)),
    "",
    `Bộ được chọn: α/β/γ = ${weights(report.grid.best.weights)}`,
    "",
  ];
  return lines.join("\n");
}

/** "Dành cho bạn" (AI-10) với trọng số production và trọng số grid chọn trên validation. */
function forYouSettings(
  report: OfflineEvalReport,
): Array<{ label: string; weights: HybridWeights }> {
  return [
    { label: "Dành cho bạn, trọng số mặc định", weights: DEFAULT_WEIGHTS },
    { label: "Dành cho bạn, trọng số grid", weights: report.grid.best.weights },
  ];
}

function renderForYou(results: ForYouEvalResult[]): string {
  const buckets = results[0]?.byHistoryLength ?? [];
  return [
    "### Dành cho bạn (AI-10): HR@K theo người dùng, hàm production `rankForYou`",
    "",
    ...METRIC_HEADER,
    ...results.map((r) => metricRow(`${r.label} (${weights(r.weights)})`, r.metrics)),
    "",
    `| Cấu hình | ${buckets.map((b) => `HR@10 lịch sử ${b.bucket} (n=${b.users}) (%)`).join(" | ")} | Lý do cá nhân (%) | ${Object.keys(results[0]?.reasonShare ?? {}).join(" (%) | ")} (%) |`,
    `| --- | ${buckets.map(() => "---").join(" | ")} | --- | ${Object.keys(
      results[0]?.reasonShare ?? {},
    )
      .map(() => "---")
      .join(" | ")} |`,
    ...results.map(
      (r) =>
        `| ${r.label} | ${r.byHistoryLength.map((b) => (b.users ? pct(b.hr10) : "—")).join(" | ")} | ${pct(r.personalReasonShare)} | ${Object.values(r.reasonShare).map(pct).join(" | ")} |`,
    ),
    "",
  ].join("\n");
}

function renderCategories(results: CategoryEvalResult[]): string {
  return [
    "### Suy luận thể loại so với nhãn Wikidata (P136)",
    "",
    "| Biến thể văn bản | Item | Gán được (%) | Accuracy (%) | Accuracy nhãn bất kỳ (%) | Macro-F1 | Baseline lớp đa số (%) |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...results.map(
      (r) =>
        `| ${r.variant} | ${r.items} | ${pct(r.assigned)} | ${pct(r.accuracy)} | ${pct(r.accuracyAny)} | ${num(r.macroF1)} | ${pct(r.majorityAccuracy)} (${r.majoritySlug}) |`,
    ),
    "",
  ].join("\n");
}

function main(): void {
  const dataset = arg("dataset") ?? "synthetic";
  const out = arg("out");
  const started = Date.now();
  let markdown: string;
  let json: unknown;

  if (dataset === "synthetic") {
    const categories = parseCategorySeed(readFileSync(CATEGORY_SEED_SQL, "utf8"));
    const { artists } = JSON.parse(
      readFileSync(resolve(SERVICE_ROOT, "data/artists.json"), "utf8"),
    ) as { artists: ArtistRecord[] };
    const personas = readFileSync(resolve(SERVICE_ROOT, "data/personas.jsonl"), "utf8")
      .split("\n")
      .filter((line) => line.trim())
      .map((line) => JSON.parse(line) as PersonaRecord);
    const synthetic = generateSynthetic(artists, personas, categories, SYNTHETIC_SEED);
    const report = runOfflineEval(synthetic.dataset, RANDOM_SEED);
    const categoryResults = [
      evaluateCategories(
        'Mô tả như seed (có dòng "Thể loại: …")',
        synthetic.labeledItems,
        categories,
      ),
      evaluateCategories(
        "Chỉ tên nghệ sĩ",
        synthetic.labeledItems.map((item) => ({
          ...item,
          text: item.text.split(" – ")[0] ?? item.text,
        })),
        categories,
      ),
    ];
    const inferred = new Map(
      synthetic.dataset.items.map((item) => [
        item.id,
        inferCategoryByKeywords(item.text, categories),
      ]),
    );
    const forYou = runForYouEval(
      synthetic.dataset,
      forYouSettings(report),
      (id) => inferred.get(id) ?? null,
    );
    markdown = [
      renderReport(report),
      renderForYou(forYou),
      `Persona có sở thích suy từ văn bản: ${synthetic.personasWithTextPreference}/${personas.length} (còn lại gán ngẫu nhiên theo seed).`,
      "",
      renderCategories(categoryResults),
    ].join("\n");
    json = {
      report,
      forYou,
      categories: categoryResults,
      personasWithTextPreference: synthetic.personasWithTextPreference,
    };
  } else if (dataset === "uci") {
    const dir = resolve(arg("uci-dir") ?? resolve(SERVICE_ROOT, "data/uci"));
    const files = readdirSync(dir)
      .filter((f) => /\.(csv|xlsx)$/i.test(f))
      .sort();
    if (files.length === 0) throw new Error(`no .xlsx or .csv files in ${dir}`);
    const purchases: UciPurchase[] = [];
    for (const f of files) {
      if (/\.xlsx$/i.test(f)) {
        for (const sheet of readXlsxSheets(readFileSync(resolve(dir, f)))) {
          for (const p of parseUciRows(sheet.rows, `${f}:${sheet.name}`)) purchases.push(p);
        }
      } else {
        for (const p of parseUciCsv(readFileSync(resolve(dir, f), "utf8"), f)) purchases.push(p);
      }
    }
    const uci = buildUciDataset(purchases);
    const report = runOfflineEval(uci, RANDOM_SEED);
    // UCI không có thể loại: bỏ qua dự phòng CATEGORY.
    const forYou = runForYouEval(uci, forYouSettings(report));
    markdown = [
      renderReport(report),
      renderForYou(forYou),
      `File: ${files.join(", ")} · dòng mua hợp lệ: ${purchases.length} · lọc: ${JSON.stringify(UCI_FILTER)}`,
      "",
    ].join("\n");
    json = { report, forYou, files, validPurchaseRows: purchases.length, filter: UCI_FILTER };
  } else {
    throw new Error(`unknown --dataset ${dataset} (synthetic|uci)`);
  }

  process.stdout.write(
    `${markdown}\nThời gian chạy: ${((Date.now() - started) / 1000).toFixed(1)} s\n`,
  );
  if (out) writeFileSync(resolve(out), `${JSON.stringify(json, null, 2)}\n`);
}

try {
  main();
} catch (err: unknown) {
  process.stderr.write(`eval:reco failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
}
