import { neutralizeDelimiters } from "../guardrail/injection";

/**
 * Logic thuần cho F19 (AI-15): dựng prompt, kiểm số trong đầu ra LLM và bản mẫu dự phòng.
 * LLM chỉ diễn đạt: mọi con số trong câu trả lời phải có trong dữ liệu đã đưa vào, nếu không thì
 * dùng bản mẫu (không có số bịa nào tới tay organizer).
 */

export interface DraftInput {
  title: string;
  venue: string;
  /** Tên hiển thị của thể loại (đã tra từ slug), null khi organizer không chọn. */
  categoryName: string | null;
}

/** Số liệu tổng của một sự kiện, tính ở server từ `GET /organizer/events/:id/stats` (finance). */
export interface SalesFigures {
  tickets_sold: number;
  ticket_gross_vnd: number;
  merch_gross_vnd: number;
  gross_vnd: number;
  net_vnd: number;
  vat_vnd: number;
}

/** Trần ký tự của đầu ra trả cho organizer (đầu ra LLM dài hơn thì cắt ở ranh giới câu). */
export const DRAFT_MAX_CHARS = 2000;
export const SUMMARY_MAX_CHARS = 1000;

const UNITS: Readonly<Record<string, number>> = {
  k: 1e3,
  nghìn: 1e3,
  ngàn: 1e3,
  tr: 1e6,
  triệu: 1e6,
  tỷ: 1e9,
  tỉ: 1e9,
};

/**
 * Số có phân cách (1.200.000 / 1,200,000 / 1,2) kèm đơn vị tùy chọn (k, nghìn, triệu, tr, tỷ).
 * Đơn vị phải đứng riêng (không phải đầu của chữ khác, ví dụ "trong").
 */
const NUMBER = /(\d+(?:[.,]\d+)*)(?:\s*(k|nghìn|ngàn|triệu|tr|tỷ|tỉ)(?![\p{L}\p{N}]))?/giu;

/** "1.200.000" → 1200000; "1,2" → 1.2; "1.250" → 1250 (kiểu Việt Nam: nhóm 3 chữ số là phân cách nghìn). */
function parseDigits(raw: string): number {
  const parts = raw.split(/[.,]/);
  if (parts.length === 1) return Number(raw);
  const tail = parts.slice(1);
  if (tail.every((p) => p.length === 3)) return Number(parts.join(""));
  const last = parts[parts.length - 1] ?? "";
  return Number(`${parts.slice(0, -1).join("")}.${last}`);
}

/** Mọi giá trị số xuất hiện trong văn bản, đã quy về đơn vị gốc (VND, vé…). */
export function extractNumbers(text: string): number[] {
  const out: number[] = [];
  for (const match of text.normalize("NFKC").matchAll(NUMBER)) {
    const unit = match[2]?.toLowerCase();
    const value = parseDigits(match[1] ?? "") * (unit ? (UNITS[unit] ?? 1) : 1);
    // Làm tròn tới đơn vị để 1,2 × 1e6 không lệch dấu phẩy động.
    if (Number.isFinite(value)) out.push(Math.round(value * 1000) / 1000);
  }
  return out;
}

/** Các số trong `text` không có trong tập cho phép (rỗng nghĩa là đầu ra bám đúng dữ liệu). */
export function ungroundedNumbers(text: string, allowed: Iterable<number>): number[] {
  const ok = new Set(allowed);
  return extractNumbers(text).filter((n) => !ok.has(n));
}

const tag = (name: string, value: string): string =>
  `<${name}>${neutralizeDelimiters(value)}</${name}>`;

/** Prompt người dùng cho nháp mô tả. Dữ liệu đã che PII; delimiter bị vô hiệu hóa. */
export function buildDraftPrompt(input: DraftInput): string {
  return [
    "<event>",
    tag("title", input.title),
    tag("venue", input.venue),
    tag("category", input.categoryName ?? "không rõ"),
    "</event>",
  ].join("\n");
}

/** Số được phép trong bản nháp: chỉ những số có sẵn trong đầu vào (ví dụ năm trong tiêu đề). */
export function draftAllowedNumbers(input: DraftInput): number[] {
  return extractNumbers([input.title, input.venue, input.categoryName ?? ""].join("\n"));
}

export function templateDraft(input: DraftInput): string {
  const category = input.categoryName ? ` thuộc thể loại ${input.categoryName}` : "";
  return [
    `${input.title} là sự kiện${category}, diễn ra tại ${input.venue}.`,
    "Hãy bổ sung thời gian, nghệ sĩ hoặc khách mời, chương trình, quy định vào cửa và thông tin vé trước khi đăng.",
  ].join("\n\n");
}

/** Cộng dồn số liệu finance thành con số tổng; tiền là chuỗi số nguyên VND. */
export function computeFigures(stats: {
  sales: readonly { sold: number }[];
  revenue: readonly { category: string; gross_vnd: string; net_vnd: string; vat_vnd: string }[];
}): SalesFigures {
  type Row = (typeof stats.revenue)[number];
  const total = (rows: readonly Row[], pick: (row: Row) => string): number =>
    rows.reduce((acc, row) => acc + Number(pick(row)), 0);
  const gross = (category: string): number =>
    total(
      stats.revenue.filter((row) => row.category === category),
      (row) => row.gross_vnd,
    );
  return {
    tickets_sold: stats.sales.reduce((acc, row) => acc + row.sold, 0),
    ticket_gross_vnd: gross("TICKET"),
    merch_gross_vnd: gross("MERCH"),
    gross_vnd: total(stats.revenue, (row) => row.gross_vnd),
    net_vnd: total(stats.revenue, (row) => row.net_vnd),
    vat_vnd: total(stats.revenue, (row) => row.vat_vnd),
  };
}

/** Prompt người dùng cho tóm tắt bán vé: tiêu đề (dữ liệu) và bảng số đã tính sẵn. */
export function buildSummaryPrompt(title: string, figures: SalesFigures): string {
  return [
    tag("event_title", title),
    "<figures>",
    ...Object.entries(figures).map(([key, value]) => `${key}: ${value}`),
    "</figures>",
  ].join("\n");
}

/** Số được phép trong tóm tắt: các số trong bảng và số có sẵn trong tiêu đề. */
export function summaryAllowedNumbers(title: string, figures: SalesFigures): number[] {
  return [...Object.values(figures), ...extractNumbers(title)];
}

const vnd = (amount: number): string => `${new Intl.NumberFormat("vi-VN").format(amount)} VND`;

export function templateSummary(title: string, figures: SalesFigures): string {
  if (figures.tickets_sold === 0 && figures.gross_vnd === 0) {
    return `${title} chưa có đơn hàng nào được thanh toán.`;
  }
  return [
    `${title} đã bán ${new Intl.NumberFormat("vi-VN").format(figures.tickets_sold)} vé.`,
    `Doanh thu gộp ${vnd(figures.gross_vnd)} (vé ${vnd(figures.ticket_gross_vnd)}, merch ${vnd(figures.merch_gross_vnd)}).`,
    `Sau VAT ${vnd(figures.vat_vnd)}, doanh thu thuần là ${vnd(figures.net_vnd)}.`,
  ].join(" ");
}

/** Cắt văn bản về trần ký tự, ưu tiên cắt ở cuối câu gần nhất. */
export function clampText(text: string, maxChars: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;
  const head = trimmed.slice(0, maxChars);
  const end = Math.max(head.lastIndexOf(". "), head.lastIndexOf(".\n"));
  return (end > maxChars / 2 ? head.slice(0, end + 1) : head).trim();
}
