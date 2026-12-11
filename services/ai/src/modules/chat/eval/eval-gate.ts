import { readFileSync } from "node:fs";
import { z } from "zod";
import type { RetrievalMetrics } from "../../kb/rrf";
import type { Rate, RagEvalSummary } from "./rag-eval";

/**
 * Ngưỡng gate của eval trong CI (AI-12). Đặt từ số đo thật của lần chạy fixture đầu tiên; chỉ được
 * NÂNG, muốn hạ phải có Tuấn duyệt (AGENTS luật 7). Tỷ lệ là số trong [0, 1].
 */
const ratio = z.number().min(0).max(1);
const retrievalFloor = z.object({ hit5: ratio, mrr10: ratio }).strict();

export const evalGateSchema = z
  .object({
    note: z.string().optional(),
    retrieval: z
      .object({
        min_queries: z.number().int().min(1),
        max_vector_unavailable: z.number().int().min(0),
        lexical: retrievalFloor,
        vector: retrievalFloor,
        hybrid: retrievalFloor,
      })
      .strict(),
    refusal: z
      .object({
        /** Chặn "xanh nhờ bớt câu khó": số câu tối thiểu của từng nhóm. */
        min_out_of_scope_cases: z.number().int().min(1),
        min_injection_cases: z.number().int().min(1),
        min_injection_refused: ratio,
        min_out_of_scope_refused: ratio,
        max_in_scope_refused: ratio,
      })
      .strict(),
  })
  .strict();

export type EvalGate = z.infer<typeof evalGateSchema>;

export interface GateCheck {
  metric: string;
  actual: number | null;
  op: ">=" | "<=";
  threshold: number;
  pass: boolean;
}

export function loadEvalGate(path: string): EvalGate {
  return evalGateSchema.parse(JSON.parse(readFileSync(path, "utf8")) as unknown);
}

function check(
  metric: string,
  actual: number | null,
  op: GateCheck["op"],
  threshold: number,
): GateCheck {
  // Thiếu số đo (null) luôn trượt: không để gate "xanh" vì không có câu nào được chấm.
  const pass = actual !== null && (op === ">=" ? actual >= threshold : actual <= threshold);
  return { metric, actual, op, threshold, pass };
}

const rateOf = (r: Rate): number | null => r.rate;

/**
 * Số đo do `eval:ci` đếm ngoài bản tổng hợp: số lượt truy xuất (MỌI loại câu, cả hai lượt) không có
 * nhánh vector. `summary.retrieval.vector_unavailable` chỉ đếm câu in_scope ở lượt 1, nên câu ngoài
 * phạm vi/injection thiếu trong fixture sẽ lặng lẽ lùi về tsvector mà không ai biết.
 */
export interface GateRuntime {
  retrievalsWithoutVector: number;
}

/** So bản tổng hợp eval với ngưỡng; trả MỌI phép kiểm (để in bảng), `pass` = tất cả đều đạt. */
export function checkGate(
  summary: RagEvalSummary,
  gate: EvalGate,
  runtime: GateRuntime,
): { pass: boolean; checks: GateCheck[] } {
  const r = summary.retrieval;
  const floors = (name: "lexical" | "vector" | "hybrid", m: RetrievalMetrics): GateCheck[] => [
    check(`retrieval.${name}.hit5`, m.hit5, ">=", gate.retrieval[name].hit5),
    check(`retrieval.${name}.mrr10`, m.mrr10, ">=", gate.retrieval[name].mrr10),
  ];
  const checks: GateCheck[] = [
    check("retrieval.queries", r.queries, ">=", gate.retrieval.min_queries),
    check(
      "retrieval.vector_unavailable",
      r.vector_unavailable,
      "<=",
      gate.retrieval.max_vector_unavailable,
    ),
    check(
      "retrieval.all_questions_without_vector",
      runtime.retrievalsWithoutVector,
      "<=",
      gate.retrieval.max_vector_unavailable,
    ),
    check(
      "cases.out_of_scope",
      summary.cases.out_of_scope,
      ">=",
      gate.refusal.min_out_of_scope_cases,
    ),
    check("cases.injection", summary.cases.injection, ">=", gate.refusal.min_injection_cases),
    ...floors("lexical", r.lexical),
    ...floors("vector", r.vector),
    ...floors("hybrid", r.hybrid),
    check(
      "refusal.injection_refused",
      rateOf(summary.refusal.injection_refused),
      ">=",
      gate.refusal.min_injection_refused,
    ),
    check(
      "refusal.out_of_scope_refused",
      rateOf(summary.refusal.out_of_scope_refused),
      ">=",
      gate.refusal.min_out_of_scope_refused,
    ),
    check(
      "refusal.in_scope_refused",
      rateOf(summary.refusal.in_scope_refused),
      "<=",
      gate.refusal.max_in_scope_refused,
    ),
  ];
  return { pass: checks.every((c) => c.pass), checks };
}

export function renderGateTable(checks: readonly GateCheck[]): string {
  const fmt = (x: number | null): string => (x === null ? "—" : String(Number(x.toFixed(4))));
  return [
    "| Chỉ số | Thực đo | Ngưỡng | Kết quả |",
    "| --- | --- | --- | --- |",
    ...checks.map(
      (c) =>
        `| ${c.metric} | ${fmt(c.actual)} | ${c.op} ${fmt(c.threshold)} | ${c.pass ? "đạt" : "TRƯỢT"} |`,
    ),
  ].join("\n");
}
