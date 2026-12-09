/**
 * Che PII trước khi văn bản tới LLM, embedding, log hoặc DB (ADR-0026 quyết định 7, AI_PLAN §10).
 *
 * Phạm vi và giới hạn (ghi vào báo cáo):
 * - Email, số điện thoại Việt Nam (0… / +84…, cho phép khoảng trắng, chấm, gạch), CCCD 12 số,
 *   CMND 9 số (liền nhau).
 * - Họ tên chỉ được che khi đi sau cụm dẫn ("tên tôi là", "họ tên:", "tôi là" + chữ hoa…).
 *   Regex không thể nhận ra mọi họ tên; tên đứng một mình không có cụm dẫn sẽ lọt.
 * - Thiên về che thừa: dãy 9 hoặc 12 chữ số liền nhau (kể cả số tiền không có dấu chấm) bị che.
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
// CCCD 12 số chạy TRƯỚC số điện thoại để dãy 12 số bắt đầu bằng 0 không bị cắt thành SĐT.
const ID_12 = /(?<!\d)\d{12}(?!\d)/g;
// Di động 10 số (0 + 9) hoặc cố định 11 số (0 + 10); dạng +84/84 bỏ số 0 đầu.
const PHONE = /(?<![\d+])(?:\+84|84|0)[\s.-]?(?:\d[\s.-]?){8,9}\d(?!\d)/g;
const ID_9 = /(?<!\d)\d{9}(?!\d)/g;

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

function replaceCounting(
  text: string,
  pattern: RegExp,
  replacer: (match: string, ...groups: string[]) => string,
): { text: string; count: number } {
  let count = 0;
  const out = text.replace(pattern, (match: string, ...rest: unknown[]) => {
    count += 1;
    const groups = rest.filter((value): value is string => typeof value === "string");
    return replacer(match, ...groups);
  });
  return { text: out, count };
}

export function maskPii(input: string): MaskResult {
  // NFC trước: chữ tiếng Việt dạng tổ hợp (NFD) sẽ làm lệch ranh giới từ.
  let text = input.normalize("NFC");
  const counts: Record<PiiKind, number> = { email: 0, phone: 0, id_number: 0, name: 0 };

  const steps: ReadonlyArray<[PiiKind, RegExp, (m: string, ...g: string[]) => string]> = [
    ["email", EMAIL, () => PII_TOKENS.email],
    ["id_number", ID_12, () => PII_TOKENS.id_number],
    ["phone", PHONE, () => PII_TOKENS.phone],
    ["id_number", ID_9, () => PII_TOKENS.id_number],
    ["name", EXPLICIT_NAME, (_m, cue = "") => `${cue}${PII_TOKENS.name}`],
    ["name", WEAK_NAME, (_m, cue = "") => `${cue}${PII_TOKENS.name}`],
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
