import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { foldVietnamese } from "../guardrail/injection";
import { EMPTY_FILTERS, type SearchFilters } from "./search-filters";

/**
 * Đo độ khớp bộ lọc của tìm kiếm ngôn ngữ tự nhiên (AI-13, AI_PLAN §8). Bộ câu là dữ liệu TỔNG HỢP
 * (`synthetic=true`) do agent viết, có đáp án bộ lọc và ngày tham chiếu cố định.
 */
export const DEFAULT_SEARCH_EVAL_PATH = resolve(
  __dirname,
  "..",
  "..",
  "..",
  "data",
  "search",
  "eval-search.jsonl",
);

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const caseSchema = z.object({
  id: z.string().min(1),
  query: z.string().min(1),
  today: day,
  expected: z
    .object({
      q: z.string().nullable().optional(),
      category: z.string().nullable().optional(),
      date_from: day.nullable().optional(),
      date_to: day.nullable().optional(),
      min_price_vnd: z.number().int().nullable().optional(),
      max_price_vnd: z.number().int().nullable().optional(),
    })
    .strict(),
  tags: z.array(z.string()).optional(),
  synthetic: z.literal(true),
});

export interface SearchEvalCase {
  id: string;
  query: string;
  today: string;
  expected: SearchFilters;
  tags: string[];
}

export function loadSearchEvalCases(path = DEFAULT_SEARCH_EVAL_PATH): SearchEvalCase[] {
  return readFileSync(path, "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "")
    .map((line) => {
      const parsed = caseSchema.parse(JSON.parse(line));
      return {
        id: parsed.id,
        query: parsed.query,
        today: parsed.today,
        expected: { ...EMPTY_FILTERS, ...parsed.expected },
        tags: parsed.tags ?? [],
      };
    });
}

/** Bốn nhóm trường được chấm; ngày và giá chấm theo cặp (cả hai đầu phải đúng). */
export const FIELD_GROUPS = ["q", "category", "dates", "prices"] as const;
export type FieldGroup = (typeof FIELD_GROUPS)[number];

/** `q` so không dấu, không phân biệt hoa thường, gộp khoảng trắng; null chỉ khớp null. */
function sameKeyword(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return a === b;
  const fold = (s: string): string => foldVietnamese(s).replace(/\s+/g, " ").trim();
  return fold(a) === fold(b);
}

export function compareFilters(
  expected: SearchFilters,
  actual: SearchFilters,
): Record<FieldGroup, boolean> {
  return {
    q: sameKeyword(expected.q, actual.q),
    category: expected.category === actual.category,
    dates: expected.date_from === actual.date_from && expected.date_to === actual.date_to,
    prices:
      expected.min_price_vnd === actual.min_price_vnd &&
      expected.max_price_vnd === actual.max_price_vnd,
  };
}

export interface FilterMatchSummary {
  cases: number;
  /** Tỷ lệ câu khớp theo từng nhóm trường (0..1). */
  fields: Record<FieldGroup, number>;
  /** Tỷ lệ câu khớp cả bốn nhóm. */
  exact: number;
}

export function summarizeMatches(
  rows: ReadonlyArray<Record<FieldGroup, boolean>>,
): FilterMatchSummary {
  const n = rows.length;
  const rate = (hits: number): number => (n === 0 ? 0 : hits / n);
  const fields = Object.fromEntries(
    FIELD_GROUPS.map((group) => [group, rate(rows.filter((r) => r[group]).length)]),
  ) as Record<FieldGroup, number>;
  const exact = rate(rows.filter((r) => FIELD_GROUPS.every((group) => r[group])).length);
  return { cases: n, fields, exact };
}

/** Phân vị theo phương pháp nearest-rank. */
export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))] ?? null;
}
