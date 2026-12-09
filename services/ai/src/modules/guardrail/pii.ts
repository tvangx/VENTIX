/**
 * Che PII trước khi văn bản tới LLM, embedding, log hoặc DB (ADR-0026 quyết định 7, AI_PLAN §10).
 *
 * Phạm vi và giới hạn (ghi vào báo cáo):
 * - Chuẩn hóa NFKC trước: chữ số/ký tự full-width ("０９１２…", "＠") thành ASCII.
 * - Email.
 * - Số điện thoại Việt Nam: 0… / 84… / +84… / (+84)… / +84 (0)…, cho phép dấu cách, chấm, gạch.
 * - CCCD 12 số và CMND 9 số: liền nhau hoặc chia nhóm 3-3-3(-3) / 4-4-4 bằng CÙNG một dấu
 *   (cách, chấm, gạch).
 * - Hộ chiếu Việt Nam: 1 chữ cái + 7 chữ số.
 * - Dãy 9 số có ngữ cảnh tiền tệ ("giá 150.000.000", "150000000 đồng") KHÔNG bị che.
 *   Đơn vị sau số phải là từ trọn vẹn (đ, ₫, đồng, vnd, k, nghìn, triệu…), không phải đầu từ khác.
 *   Đánh đổi: một CMND đứng ngay sau "giá/phí/tổng…" hoặc ngay trước đơn vị tiền sẽ lọt.
 * - Số đứng cạnh số khác (cách bởi dấu cách/gạch) vẫn bị che; dãy dài hơn mẫu có thể bị che một
 *   phần (thiên về che thừa).
 * - Họ tên chỉ được che khi đi sau cụm dẫn ("tên tôi là", "họ tên:", "tôi là" + chữ hoa…).
 *   Regex không thể nhận ra mọi họ tên; tên đứng một mình không có cụm dẫn sẽ lọt.
 * - Mã dạng 1 chữ + 7 số khác (nếu có) bị che nhầm thành [ID_NUMBER] (thiên về che thừa).
 */

export type PiiKind = "email" | "phone" | "id_number" | "name";

export interface MaskResult {
  text: string;
  /** Chỉ đếm số lượng theo loại để log/metric; không giữ giá trị gốc. */
  counts: Record<PiiKind, number>;
}

export const PII_TOKENS: Record<PiiKind, string> = {
  email: "[EMAIL]",
  phone: "[PHONE]",
  id_number: "[ID_NUMBER]",
  name: "[NAME]",
};

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;

// Ranh giới số: không dính liền chữ/số. Số khác đứng cạnh sau dấu cách/gạch (ví dụ hai SĐT liền nhau)
// KHÔNG chặn việc che: thà che thừa còn hơn bỏ lọt cả cụm (review lần chạy 2, B2).
// Riêng dấu chấm/phẩy nối chữ số ("1.500.000.000") là một số duy nhất → không cắt ra một phần.
const NUM_START = "(?<![\\p{L}\\d])(?<!\\d[.,])";
const NUM_END = "(?![\\p{L}\\d])(?![.,]\\d)";

// Hộ chiếu chạy trước để "C1234567" không bị phần khác cắt.
const PASSPORT = new RegExp(`${NUM_START}[A-Za-z]\\d{7}${NUM_END}`, "gu");
// CCCD 12 số chạy TRƯỚC số điện thoại để dãy 12 số bắt đầu bằng 0 không bị cắt thành SĐT.
// \1/\2: nhóm phải dùng CÙNG một dấu phân cách (tránh gộp các số rời như ngày giờ).
const ID_12 = new RegExp(
  `${NUM_START}(?:\\d{12}|\\d{3}([ .\\-])\\d{3}\\1\\d{3}\\1\\d{3}|\\d{4}([ .\\-])\\d{4}\\2\\d{4})${NUM_END}`,
  "gu",
);
// Di động: 0 + 9 số; cố định: 0 + 10 số. Dạng quốc tế bỏ số 0 (có thể ghi "(0)").
const PHONE = new RegExp(
  `(?<![\\p{L}\\d+(])(?:\\(\\s*\\+?84\\s*\\)|\\+?84)[ .\\-]*(?:\\(0\\)[ .\\-]*)?\\d(?:[ .\\-]?\\d){8,9}${NUM_END}` +
    `|${NUM_START}0\\d(?:[ .\\-]?\\d){8,9}${NUM_END}`,
  "gu",
);
const ID_9 = new RegExp(`${NUM_START}(?:\\d{9}|\\d{3}([ .\\-])\\d{3}\\1\\d{3})${NUM_END}`, "gu");

// Ngữ cảnh tiền tệ cho dãy 9 số (nit review: không che nhầm giá tiền).
const MONEY_BEFORE =
  /(?:giá|phí|tổng|tiền|thanh\s+toán|hoàn|trả|số\s+dư|chi\s+phí|doanh\s+thu)(?:\s+vé)?\s*(?:là|:|=)?\s*$/iu;
// Đơn vị phải là một từ trọn vẹn: "đ" không được khớp đầu "đã", "đổi", "được" (review lần chạy 2, B1).
const MONEY_AFTER = /^\s*(?:₫|(?:đồng|đ|vnđ|vnd|k|nghìn|ngàn|triệu)(?![\p{L}\p{M}\d]))/iu;

function isMoneyContext(text: string, start: number, end: number): boolean {
  return (
    MONEY_BEFORE.test(text.slice(Math.max(0, start - 30), start)) ||
    MONEY_AFTER.test(text.slice(end, end + 12))
  );
}

/** Viết cụm từ thành regex không phân biệt hoa thường mà KHÔNG dùng cờ `i` (cờ `i` làm \p{Lu} khớp cả chữ thường). */
function caseless(phrase: string): string {
  return [...phrase]
    .map((ch) => {
      if (ch === " ") return "\\s+";
      const upper = ch.toUpperCase();
      const lower = ch.toLowerCase();
      return upper === lower ? ch : `[${lower}${upper}]`;
    })
    .join("");
}

const CAP_WORD = "\\p{Lu}[\\p{L}\\p{M}]*";
const CAP_NAME = `${CAP_WORD}(?:\\s+${CAP_WORD}){0,4}`;
const ANY_WORD = "[\\p{L}\\p{M}]+";
// Tên viết thường chỉ được nhận khi ngay sau là dấu câu hoặc hết chuỗi, để không nuốt cả câu hỏi.
const LOWER_NAME = `${ANY_WORD}(?:\\s+${ANY_WORD}){0,3}(?=\\s*(?:[,.;:!?\\n]|$))`;

/** Cụm dẫn rõ ràng là đang nêu tên: chấp nhận cả tên viết thường. */
const EXPLICIT_CUES = [
  "họ và tên",
  "họ tên",
  "tên tôi là",
  "tên mình là",
  "tên em là",
  "tên anh là",
  "tên chị là",
  "tôi tên là",
  "mình tên là",
  "em tên là",
  "tôi tên",
  "mình tên",
  "em tên",
  "my name is",
];
/** Cụm dẫn mơ hồ ("tôi là sinh viên"): chỉ che khi theo sau là các từ viết hoa. */
const WEAK_CUES = ["tôi là", "mình là", "em là", "i am"];

const cueGroup = (cues: readonly string[]): string =>
  cues
    .slice()
    .sort((a, b) => b.length - a.length)
    .map(caseless)
    .join("|");

const EXPLICIT_NAME = new RegExp(
  `(?<![\\p{L}\\p{M}])((?:${cueGroup(EXPLICIT_CUES)})(?:\\s*(?:là|:|-))?\\s*)(${CAP_NAME}|${LOWER_NAME})`,
  "gu",
);
const WEAK_NAME = new RegExp(
  `(?<![\\p{L}\\p{M}])((?:${cueGroup(WEAK_CUES)})\\s+)(${CAP_NAME})`,
  "gu",
);

interface MatchInfo {
  match: string;
  /** Nhóm bắt đầu tiên (cụm dẫn của họ tên); "" nếu không có. */
  first: string;
  start: number;
  whole: string;
}

/** Trả chuỗi thay thế, hoặc null để GIỮ NGUYÊN (không đếm). */
type Replacer = (info: MatchInfo) => string | null;

function replaceCounting(
  text: string,
  pattern: RegExp,
  replacer: Replacer,
): { text: string; count: number } {
  let count = 0;
  const out = text.replace(pattern, (match: string, ...rest: unknown[]) => {
    // Đối số của callback: các nhóm bắt, rồi offset (number), rồi toàn chuỗi.
    const offsetIndex = rest.findIndex((value) => typeof value === "number");
    const start = rest[offsetIndex] as number;
    const whole = rest[offsetIndex + 1] as string;
    const first = typeof rest[0] === "string" && offsetIndex > 0 ? rest[0] : "";
    const replaced = replacer({ match, first, start, whole });
    if (replaced === null) return match;
    count += 1;
    return replaced;
  });
  return { text: out, count };
}

export function maskPii(input: string): MaskResult {
  // NFKC: gộp chữ tiếng Việt dạng tổ hợp (NFD) và đổi chữ số/ký tự full-width về ASCII.
  let text = input.normalize("NFKC");
  const counts: Record<PiiKind, number> = { email: 0, phone: 0, id_number: 0, name: 0 };

  const steps: ReadonlyArray<[PiiKind, RegExp, Replacer]> = [
    ["email", EMAIL, () => PII_TOKENS.email],
    ["id_number", PASSPORT, () => PII_TOKENS.id_number],
    ["id_number", ID_12, () => PII_TOKENS.id_number],
    ["phone", PHONE, () => PII_TOKENS.phone],
    [
      "id_number",
      ID_9,
      ({ match, start, whole }) =>
        isMoneyContext(whole, start, start + match.length) ? null : PII_TOKENS.id_number,
    ],
    ["name", EXPLICIT_NAME, ({ first }) => `${first}${PII_TOKENS.name}`],
    ["name", WEAK_NAME, ({ first }) => `${first}${PII_TOKENS.name}`],
  ];
  for (const [kind, pattern, replacer] of steps) {
    const result = replaceCounting(text, pattern, replacer);
    text = result.text;
    counts[kind] += result.count;
  }
  return { text, counts };
}

export function totalMasked(counts: Record<PiiKind, number>): number {
  return counts.email + counts.phone + counts.id_number + counts.name;
}
