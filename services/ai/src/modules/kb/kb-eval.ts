import { readFileSync } from "node:fs";
import { z } from "zod";
import { documentIdFor } from "./chunker";
import { CandidateLists, KbRetriever } from "./kb-retriever";
import { retrievalMetrics, RetrievalMetrics } from "./rrf";

const caseSchema = z.object({
  id: z.string().min(1),
  question: z.string().min(1),
  /**
   * Các chunk trả lời đúng: khóa nguồn của tài liệu (như `policy:giu-ghe`) và `ord`. Có thể nhiều
   * hơn một vì FAQ và chính sách trùng nội dung.
   */
  expected: z.array(z.object({ doc: z.string().min(1), ord: z.number().int().min(0) })).min(1),
  synthetic: z.literal(true),
});

export type KbEvalCase = z.infer<typeof caseSchema>;

/** Đọc tập câu nháp (JSONL); mọi câu phải gắn `synthetic: true` (AI_PLAN §10). */
export function loadEvalCases(path: string): KbEvalCase[] {
  return readFileSync(path, "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line) => caseSchema.parse(JSON.parse(line) as unknown));
}

export interface KbEvalReport {
  cases: number;
  /** Số câu mà nhánh vector không chạy được (Embedder lỗi/tắt); các câu này tính trượt cho vector. */
  vector_unavailable: number;
  lexical: RetrievalMetrics;
  vector: RetrievalMetrics;
  hybrid: RetrievalMetrics;
}

const keyOf = (c: { document_id: string; ord: number }): string => `${c.document_id}#${c.ord}`;

/**
 * So sánh ba cách truy xuất trên cùng tập câu: chỉ tsvector, chỉ vector, RRF. Mỗi câu chỉ embed một
 * lần; chạy tuần tự và nghỉ `pauseMs` giữa các câu để không vượt quota bậc miễn phí.
 */
export async function evaluateRetrieval(
  cases: KbEvalCase[],
  candidates: (question: string) => Promise<CandidateLists>,
  options: { pauseMs: number; sleep?: (ms: number) => Promise<void> },
): Promise<KbEvalReport> {
  const sleep =
    options.sleep ??
    ((ms: number) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms);
      }));
  const targets: string[][] = [];
  const lexical: string[][] = [];
  const vector: string[][] = [];
  const hybrid: string[][] = [];
  let unavailable = 0;
  for (const [i, testCase] of cases.entries()) {
    if (i > 0 && options.pauseMs > 0) await sleep(options.pauseMs);
    const lists = await candidates(testCase.question);
    targets.push(testCase.expected.map((e) => `${documentIdFor(e.doc)}#${e.ord}`));
    lexical.push(lists.lexical.map(keyOf));
    if (lists.vector === null) unavailable += 1;
    vector.push((lists.vector ?? []).map(keyOf));
    hybrid.push(KbRetriever.fuse(lists, 10).chunks.map(keyOf));
  }
  return {
    cases: cases.length,
    vector_unavailable: unavailable,
    lexical: retrievalMetrics(lexical, targets),
    vector: retrievalMetrics(vector, targets),
    hybrid: retrievalMetrics(hybrid, targets),
  };
}
