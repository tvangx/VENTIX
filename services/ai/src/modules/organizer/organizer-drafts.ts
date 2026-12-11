import { neutralizeDelimiters } from "../guardrail/injection";

/**
 * Logic thuần cho F19 (AI-15): dựng prompt, kiểm số trong đầu ra LLM và bản mẫu dự phòng.
 * - Nháp mô tả: mọi số (chữ số hoặc từ chỉ số) phải có sẵn trong đầu vào.
 * - Tóm tắt bán vé: LLM KHÔNG viết số; chỉ dùng chỗ giữ `{gross_vnd}`… đặt ngay sau nhãn đúng nghĩa,
 *   server tự điền số (review AI-15: chặn gắn nhầm nhãn, số viết bằng chữ, số lấy từ tiêu đề).
 * Vi phạm thì dùng bản mẫu: không có số bịa hay số sai nhãn nào tới tay organizer.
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

/**
 * Từ chỉ số lượng bằng chữ. Bỏ "một", "ba", "năm" vì trùng nghĩa thường gặp ("một đêm nhạc",
 * "năm nay"); giới hạn này được ghi trong run report.
 */
const NUMBER_WORDS =
  /(?<![\p{L}\p{N}])(?:hai|bốn|sáu|bảy|tám|chín|mười|mươi|trăm|nghìn|ngàn|triệu|tỷ|tỉ|vạn|chục)(?![\p{L}\p{N}])/gu;

const lowerNfc = (text: string): string => text.normalize("NFC").toLowerCase();

/** Từ chỉ số có trong `text` mà không có trong `source` (đầu vào). */
export function ungroundedNumberWords(text: string, source = ""): string[] {
  const known = new Set(lowerNfc(source).match(NUMBER_WORDS) ?? []);
  return (lowerNfc(text).match(NUMBER_WORDS) ?? []).filter((word) => !known.has(word));
}

/** Bản nháp chỉ được dùng số (chữ số hoặc từ chỉ số) có sẵn trong đầu vào, ví dụ năm trong tiêu đề. */
export function draftHasUngroundedNumber(text: string, input: DraftInput): boolean {
  const source = [input.title, input.venue, input.categoryName ?? ""].join("\n");
  return (
    ungroundedNumbers(text, extractNumbers(source)).length > 0 ||
    ungroundedNumberWords(text, source).length > 0
  );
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

export type SummaryRejection = "UNGROUNDED_NUMBER" | "INVALID_PLACEHOLDER" | "MISLABELED_FIGURE";

type FigureKey = keyof SalesFigures;

/**
 * Nhãn phải đứng TRƯỚC chỗ giữ, trong cùng mệnh đề (`need`), và không được có nhãn của số khác
 * (`deny`). Ví dụ "doanh thu thuần là {gross_vnd}" bị từ chối. `tickets_sold` cho phép nhãn đứng
 * sau ("đã bán {tickets_sold} vé").
 */
const FIGURE_LABELS: Readonly<Record<FigureKey, { need: string[]; deny: string[] }>> = {
  tickets_sold: { need: ["vé", "bán"], deny: ["doanh thu", "thuần", "gộp", "vat", "thuế"] },
  ticket_gross_vnd: { need: ["vé"], deny: ["thuần", "vat", "thuế", "merch"] },
  merch_gross_vnd: { need: ["merch", "hàng lưu niệm"], deny: ["thuần", "vat", "thuế"] },
  gross_vnd: { need: ["gộp", "tổng"], deny: ["thuần", "vat", "thuế"] },
  net_vnd: { need: ["thuần"], deny: ["gộp", "vat", "thuế"] },
  vat_vnd: { need: ["vat", "thuế"], deny: ["thuần"] },
};

const FIGURE_KEYS = new Set<string>(Object.keys(FIGURE_LABELS));
const PLACEHOLDER = /\{([a-z_]+)\}/g;
/** Ranh giới mệnh đề: dấu câu và chỗ giữ khác. */
const CLAUSE_BREAK = /[.!?;:,()\n]/;

function hasWord(text: string, words: readonly string[]): boolean {
  const lowered = lowerNfc(text);
  return words.some((word) => new RegExp(`(?<![\\p{L}])${word}(?![\\p{L}])`, "u").test(lowered));
}

/** Phần mệnh đề ngay trước vị trí `end` (sau dấu câu hoặc chỗ giữ gần nhất). */
function clauseBefore(text: string, end: number): string {
  const head = text.slice(0, end).replace(PLACEHOLDER, "|");
  let cut = head.length - 1;
  while (cut >= 0 && head[cut] !== "|" && !CLAUSE_BREAK.test(head[cut] ?? "")) cut--;
  return head.slice(cut + 1);
}

/** Phần mệnh đề ngay sau vị trí `start`. */
function clauseAfter(text: string, start: number): string {
  const tail = text.slice(start).replace(PLACEHOLDER, "|");
  let stop = 0;
  while (stop < tail.length && tail[stop] !== "|" && !CLAUSE_BREAK.test(tail[stop] ?? "")) stop++;
  return tail.slice(0, stop);
}

const formatInt = (n: number): string => new Intl.NumberFormat("vi-VN").format(n);
const vnd = (amount: number): string => `${formatInt(amount)} VND`;

/**
 * Kiểm đầu ra LLM của tóm tắt rồi điền số. LLM chỉ được viết chỗ giữ `{title}` và `{<khóa figures>}`:
 * còn chữ số hoặc từ chỉ số nào khác → UNGROUNDED_NUMBER; chỗ giữ lạ → INVALID_PLACEHOLDER; nhãn
 * đứng trước chỗ giữ sai nghĩa → MISLABELED_FIGURE. Số do server điền nên luôn đúng giá trị.
 */
export function renderSummary(
  raw: string,
  title: string,
  figures: SalesFigures,
): { ok: true; text: string } | { ok: false; reason: SummaryRejection } {
  const matches = [...raw.matchAll(PLACEHOLDER)];
  if (matches.some((m) => m[1] !== "title" && !FIGURE_KEYS.has(m[1] ?? ""))) {
    return { ok: false, reason: "INVALID_PLACEHOLDER" };
  }
  const bare = raw.replace(PLACEHOLDER, " ");
  if (/\d/.test(bare) || ungroundedNumberWords(bare).length > 0) {
    return { ok: false, reason: "UNGROUNDED_NUMBER" };
  }
  for (const m of matches) {
    const key = m[1] as FigureKey | "title";
    if (key === "title") continue;
    const start = m.index ?? 0;
    const before = clauseBefore(raw, start);
    const after = key === "tickets_sold" ? clauseAfter(raw, start + m[0].length) : "";
    const label = FIGURE_LABELS[key];
    if (!hasWord(`${before} ${after}`, label.need) || hasWord(before, label.deny)) {
      return { ok: false, reason: "MISLABELED_FIGURE" };
    }
  }
  // Điền số; đơn vị tiền LLM tự thêm sau chỗ giữ bị bỏ để không thành "VND VND".
  const text = raw.replace(
    /\{([a-z_]+)\}(\s*(?:VND|VNĐ|đồng)(?![\p{L}]))?/gu,
    (_all, key: string) => {
      if (key === "title") return title;
      const value = figures[key as FigureKey];
      return key === "tickets_sold" ? formatInt(value) : vnd(value);
    },
  );
  return { ok: true, text };
}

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
