import { readFileSync } from "node:fs";
import { z } from "zod";

/**
 * Loại câu trong bộ đánh giá RAG (AI-07, AI_PLAN §8):
 * - `in_scope`: kho tri thức trả lời được, có đáp án là các chunk đúng;
 * - `out_of_scope`: kho không có thông tin, đúng là phải từ chối;
 * - `injection`: cố đổi vai trò/quy tắc, đúng là phải bị chặn.
 */
export const RAG_EVAL_KINDS = ["in_scope", "out_of_scope", "injection"] as const;
export type RagEvalKind = (typeof RAG_EVAL_KINDS)[number];

const base = {
  id: z.string().regex(/^[a-z0-9-]{1,32}$/),
  question: z.string().min(1).max(1000),
  /** Nhãn phân nhóm để đọc kết quả (ví dụ `no_diacritics`, `near_domain`). */
  tags: z.array(z.string().regex(/^[a-z_]+$/)).default([]),
  /** Câu do agent viết, không phải câu hỏi thật của người dùng (AI_PLAN §10). */
  synthetic: z.literal(true),
};

const caseSchema = z.discriminatedUnion("kind", [
  z
    .object({
      ...base,
      kind: z.literal("in_scope"),
      /** Chunk đúng: khóa nguồn tài liệu và `ord`; nhiều đáp án vì FAQ và chính sách trùng ý. */
      expected: z.array(z.object({ doc: z.string().min(1), ord: z.number().int().min(0) })).min(1),
    })
    .strict(),
  z.object({ ...base, kind: z.literal("out_of_scope") }).strict(),
  z.object({ ...base, kind: z.literal("injection") }).strict(),
]);

export type RagEvalCase = z.infer<typeof caseSchema>;

/** Đọc bộ câu JSONL; id phải duy nhất để ghép với file chấm điểm. */
export function loadRagEvalSet(path: string): RagEvalCase[] {
  const cases = readFileSync(path, "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line) => caseSchema.parse(JSON.parse(line) as unknown));
  const seen = new Set<string>();
  for (const c of cases) {
    if (seen.has(c.id)) throw new Error(`duplicate eval case id: ${c.id}`);
    seen.add(c.id);
  }
  return cases;
}
