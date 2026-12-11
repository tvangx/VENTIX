import { z } from "zod";
import { foldVietnamese, neutralizeDelimiters } from "../guardrail/injection";
import { type CategoryDef, inferCategoryByKeywords } from "../recommend/category";

/**
 * Bộ lọc tìm kiếm ngôn ngữ tự nhiên (AI-13, F17). Ngày là ngày lịch Việt Nam (UTC+7), bao gồm cả hai
 * đầu; giá là số nguyên VND, so với giá vé thấp nhất của sự kiện (cách catalog lọc giá).
 */
export interface SearchFilters {
  q: string | null;
  category: string | null;
  date_from: string | null;
  date_to: string | null;
  min_price_vnd: number | null;
  max_price_vnd: number | null;
}

export const EMPTY_FILTERS: SearchFilters = {
  q: null,
  category: null,
  date_from: null,
  date_to: null,
  min_price_vnd: null,
  max_price_vnd: null,
};

/** Trần độ dài `q`: bằng trần của `GET /v1/events?q=` bên event-service. */
export const MAX_KEYWORD_CHARS = 100;

/** Lý do LLM bị bỏ qua và phải dùng tìm từ khóa (mã hữu hạn, dùng làm nhãn metric). */
export type ParseRejection =
  "INVALID_JSON" | "SCHEMA_MISMATCH" | "UNKNOWN_CATEGORY" | "UNGROUNDED_KEYWORD" | "INVALID_RANGE";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** `YYYY-MM-DD` có thật trên lịch (chặn "2026-02-30"). */
function isCalendarDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

const price = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable().optional();
const day = z.string().refine(isCalendarDate, "invalid date").nullable().optional();

/** Đầu ra LLM: `.strict()` để khóa lạ (bộ lọc bịa) làm hỏng cả kết quả thay vì bị lờ đi. */
const llmFiltersSchema = z
  .object({
    q: z.string().trim().max(MAX_KEYWORD_CHARS).nullable().optional(),
    category: z.string().nullable().optional(),
    date_from: day,
    date_to: day,
    min_price_vnd: price,
    max_price_vnd: price,
  })
  .strict();

/** Lấy đối tượng JSON trong câu trả lời; chấp nhận rào ```json và chữ thừa quanh khối `{…}`. */
export function extractJsonObject(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  try {
    return JSON.parse(text.slice(start, end + 1)) as unknown;
  } catch {
    return undefined;
  }
}

/** So khớp không dấu, không phân biệt hoa thường, gộp khoảng trắng. */
function fold(text: string): string {
  return foldVietnamese(text).replace(/\s+/g, " ").trim();
}

export type ParseOutcome =
  { ok: true; filters: SearchFilters } | { ok: false; reason: ParseRejection };

/**
 * Kiểm đầu ra LLM bằng zod rồi hậu kiểm chống bịa:
 * - thể loại phải là slug có trong bảng `categories`;
 * - `q` phải xuất hiện trong câu người dùng (so không dấu), nên LLM không thêm được từ khóa;
 * - khoảng ngày và khoảng giá không được ngược.
 */
export function validateLlmFilters(
  text: string,
  query: string,
  categorySlugs: ReadonlySet<string>,
): ParseOutcome {
  const json = extractJsonObject(text);
  if (json === undefined) return { ok: false, reason: "INVALID_JSON" };
  const parsed = llmFiltersSchema.safeParse(json);
  if (!parsed.success) return { ok: false, reason: "SCHEMA_MISMATCH" };
  const raw = parsed.data;

  const q = raw.q ? raw.q : null;
  if (q !== null && !fold(query).includes(fold(q))) {
    return { ok: false, reason: "UNGROUNDED_KEYWORD" };
  }
  const category = raw.category ?? null;
  if (category !== null && !categorySlugs.has(category)) {
    return { ok: false, reason: "UNKNOWN_CATEGORY" };
  }
  const filters: SearchFilters = {
    q,
    category,
    date_from: raw.date_from ?? null,
    date_to: raw.date_to ?? null,
    min_price_vnd: raw.min_price_vnd ?? null,
    max_price_vnd: raw.max_price_vnd ?? null,
  };
  // So chuỗi YYYY-MM-DD theo thứ tự từ điển là đúng thứ tự ngày.
  if (filters.date_from && filters.date_to && filters.date_from > filters.date_to) {
    return { ok: false, reason: "INVALID_RANGE" };
  }
  if (
    filters.min_price_vnd !== null &&
    filters.max_price_vnd !== null &&
    filters.min_price_vnd > filters.max_price_vnd
  ) {
    return { ok: false, reason: "INVALID_RANGE" };
  }
  return { ok: true, filters };
}

/**
 * Dự phòng "tìm từ khóa" (cũng là baseline khi đánh giá): luật từ khóa thể loại của AI-03; không ra
 * thể loại thì tìm nguyên câu trong tiêu đề/địa điểm (`q`).
 */
export function keywordFilters(query: string, categories: CategoryDef[]): SearchFilters {
  const category = inferCategoryByKeywords(query, categories);
  if (category) return { ...EMPTY_FILTERS, category };
  const q = query.replace(/\s+/g, " ").trim().slice(0, MAX_KEYWORD_CHARS).trim();
  return { ...EMPTY_FILTERS, q: q || null };
}

const VN_OFFSET_MS = 7 * 3_600_000;
const WEEKDAYS = ["Chủ nhật", "thứ Hai", "thứ Ba", "thứ Tư", "thứ Năm", "thứ Sáu", "thứ Bảy"];

/** Ngày hôm nay theo giờ Việt Nam, dạng `YYYY-MM-DD`. */
export function vnToday(now: Date): string {
  return new Date(now.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);
}

function weekdayOf(isoDate: string): string {
  return WEEKDAYS[new Date(`${isoDate}T00:00:00Z`).getUTCDay()] ?? "";
}

function nextDay(isoDate: string): string {
  return new Date(Date.parse(`${isoDate}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}

/** Prompt người dùng: dữ liệu bọc thẻ và đi qua `neutralizeDelimiters` (không đóng/mở được thẻ). */
export function buildSearchPrompt(query: string, today: string, categories: CategoryDef[]): string {
  return [
    `<today>${today} (${weekdayOf(today)})</today>`,
    "<categories>",
    ...categories.map((c) => `${c.slug}: ${neutralizeDelimiters(c.name)}`),
    "</categories>",
    "<query>",
    neutralizeDelimiters(query),
    "</query>",
  ].join("\n");
}

/** Tham số cho `GET /v1/events` của catalog (event-service); thể loại lọc riêng ở ai_db. */
export interface CatalogSearchQuery {
  q?: string;
  start_from: string;
  start_before?: string;
  min_price_vnd?: number;
  max_price_vnd?: number;
  limit: number;
}

/**
 * Khoảng thời gian không chứa thời điểm nào, ví dụ `date_to` đã qua nên `start_before` ≤ `start_from`
 * (`start_from` bị đẩy lên thời điểm hiện tại). Catalog trả 400 cho khoảng này; kết quả đúng là rỗng.
 */
export function isEmptyTimeRange(query: CatalogSearchQuery): boolean {
  return (
    query.start_before !== undefined &&
    Date.parse(query.start_before) <= Date.parse(query.start_from)
  );
}

/**
 * Đổi bộ lọc sang tham số catalog. Ngày lịch VN → mốc có múi giờ `+07:00`; `date_to` bao gồm nên
 * `start_before` là 0 giờ ngày kế tiếp. Không có `date_from` thì chỉ lấy sự kiện chưa bắt đầu.
 */
export function toCatalogQuery(
  filters: SearchFilters,
  now: Date,
  limit: number,
): CatalogSearchQuery {
  const nowIso = now.toISOString();
  const from = filters.date_from ? `${filters.date_from}T00:00:00+07:00` : null;
  const query: CatalogSearchQuery = {
    start_from: from && Date.parse(from) > now.getTime() ? from : nowIso,
    limit,
  };
  if (filters.q) query.q = filters.q;
  if (filters.date_to) query.start_before = `${nextDay(filters.date_to)}T00:00:00+07:00`;
  if (filters.min_price_vnd !== null) query.min_price_vnd = filters.min_price_vnd;
  if (filters.max_price_vnd !== null) query.max_price_vnd = filters.max_price_vnd;
  return query;
}
