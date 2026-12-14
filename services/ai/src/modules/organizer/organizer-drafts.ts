import { neutralizeDelimiters } from "../guardrail/injection";

/**
 * Logic thuần cho F19 (AI-15): dựng prompt nháp mô tả sự kiện theo yêu cầu tự do của ban tổ chức,
 * kiểm số trong đầu ra LLM và bản mẫu dự phòng.
 * - Mọi con số (chữ số hoặc từ chỉ số) trong bản nháp phải có sẵn trong dữ liệu đầu vào do ban tổ
 *   chức cung cấp (`title`, `venue`, `categoryName`, `userPrompt`) để AI sử dụng đúng lịch trình/
 *   điểm nhấn/giá vé mà organizer ghi, đồng thời vẫn chặn AI tự bịa số ngoài dữ liệu đầu vào.
 * - Vi phạm thì dùng bản mẫu: không có số bịa nào tới tay organizer.
 */

export interface DraftInput {
  title: string;
  venue: string;
  /** Tên hiển thị của thể loại (đã tra từ slug), null khi organizer không chọn. */
  categoryName: string | null;
  /** Yêu cầu / ý tưởng gợi ý tự do của ban tổ chức cho AI (tùy chọn, đã làm sạch). */
  userPrompt?: string | null;
}

export type DraftRejection = "UNGROUNDED_NUMBER" | "INJECTION_SUSPECTED";

/** Trần ký tự của đầu ra trả cho organizer (đầu ra LLM dài hơn thì cắt ở ranh giới câu). */
export const DRAFT_MAX_CHARS = 3000;
/** Trần ký tự của yêu cầu gợi ý tự do mà organizer nhập cho AI. */
export const USER_PROMPT_MAX_CHARS = 1000;
/** Trần ký tự cho trường cũ `style_prompt` (giữ tương thích ngược). */
export const STYLE_PROMPT_MAX_CHARS = 300;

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
  const prompt = input.userPrompt?.trim() ? input.userPrompt.trim() : "mặc định";
  return [
    "<event>",
    tag("title", input.title),
    tag("venue", input.venue),
    tag("category", input.categoryName ?? "không rõ"),
    tag("user_prompt", prompt),
    "</event>",
  ].join("\n");
}

/** Gỡ các thẻ XML khung nếu model nhẹ lặp lại định dạng đầu vào. */
const LEAKED_XML_TAGS = /<\/?(?:event|title|venue|category|user_prompt|style|context)>/gi;

export function stripLeakedDraftTags(text: string): string {
  return text.replace(LEAKED_XML_TAGS, "").trim();
}

/**
 * Từ chỉ số lượng bằng chữ. Bỏ "một", "ba", "năm" vì trùng nghĩa thường gặp ("một đêm nhạc",
 * "năm nay"); giới hạn này được ghi trong run report.
 */
const NUMBER_WORDS =
  /(?<![\p{L}\p{N}])(?:hai|bốn|sáu|bảy|tám|chín|mười|mươi|trăm|nghìn|ngàn|triệu|tỷ|tỉ|vạn|chục)(?![\p{L}\p{N}])/gu;

/** Quy đổi tương đương chữ số ↔ chữ tiếng Việt cho các từ chỉ số rõ nghĩa (ví dụ "2 phần" ↔ "hai phần"). */
const WORD_VALUE: Readonly<Record<string, number>> = {
  hai: 2,
  bốn: 4,
  sáu: 6,
  bảy: 7,
  tám: 8,
  chín: 9,
  mười: 10,
};

const DIGIT_TO_WORD: Readonly<Record<number, string>> = {
  2: "hai",
  4: "bốn",
  6: "sáu",
  7: "bảy",
  8: "tám",
  9: "chín",
  10: "mười",
};

const lowerNfc = (text: string): string => text.normalize("NFC").toLowerCase();

/** Từ chỉ số có trong `text` mà không có trong `source` (hoặc tương đương từ chữ số trong `source`). */
export function ungroundedNumberWords(text: string, source = ""): string[] {
  const known = new Set(lowerNfc(source).match(NUMBER_WORDS) ?? []);
  for (const num of extractNumbers(source)) {
    const word = DIGIT_TO_WORD[num];
    if (word) known.add(word);
  }
  return (lowerNfc(text).match(NUMBER_WORDS) ?? []).filter((word) => !known.has(word));
}

/**
 * Bản nháp chỉ được dùng số (chữ số hoặc từ chỉ số) có sẵn trong dữ liệu đầu vào của ban tổ chức
 * (gồm title, venue, category và userPrompt). Mọi con số AI tự bịa thêm vẫn bị chặn.
 */
export function draftHasUngroundedNumber(text: string, input: DraftInput): boolean {
  const source = [input.title, input.venue, input.categoryName ?? "", input.userPrompt ?? ""].join(
    "\n",
  );
  const allowedDigits = new Set(extractNumbers(source));
  for (const word of lowerNfc(source).match(NUMBER_WORDS) ?? []) {
    const value = WORD_VALUE[word];
    if (value !== undefined) allowedDigits.add(value);
  }
  return (
    ungroundedNumbers(text, allowedDigits).length > 0 ||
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

/** Cắt văn bản về trần ký tự, ưu tiên cắt ở cuối câu gần nhất. */
export function clampText(text: string, maxChars: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;
  const head = trimmed.slice(0, maxChars);
  const end = Math.max(head.lastIndexOf(". "), head.lastIndexOf(".\n"));
  return (end > maxChars / 2 ? head.slice(0, end + 1) : head).trim();
}
