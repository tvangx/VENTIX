/**
 * Che PII trước khi văn bản tới LLM, embedding, log hoặc DB (ADR-0026 quyết định 7, AI_PLAN §10).
 *
 * Cách làm (lần chạy 4 của AI-01, thay cho regex vá từng mẫu):
 * 1. Chuẩn hóa: NFKC (chữ số/ký tự full-width → ASCII, NBSP → dấu cách), xóa ký tự định dạng vô
 *    hình (\p{Cf}: zero-width, soft hyphen…), đổi mọi loại gạch ngang về "-".
 * 2. Email (regex).
 * 3. Hộ chiếu Việt Nam: 1 chữ cái + 7 chữ số.
 * 4. Số: gom "cụm" các nhóm chữ số nối bằng dấu cách/tab, chấm, phẩy, gạch, "/", "_", "(", ")", "+"
 *    (tối đa 6 ký tự phân cách liên tiếp). Trong một cụm, chọn cách chia thành các đoạn liền nhau
 *    sao cho TỔNG chữ số bị che lớn nhất (quy hoạch động); một đoạn hợp lệ khi tổng chữ số là:
 *    - SĐT quốc tế: (00)84 + (0) + 9-10 số;  - CCCD: 12 số;  - SĐT trong nước: 0 + 9-10 số;
 *    - CMND: 9 số;  - một nhóm liền ≥ 13 số (hai số dính nhau, số thẻ…).
 *    Không cần ranh giới chữ: "sđt0912345678" vẫn bị che.
 * 5. Họ tên sau cụm dẫn ("tên tôi là", "họ tên:", "tôi là" + chữ hoa…).
 *
 * Ngoại lệ tiền tệ (không che): một "dãy số tiền" (không bắt đầu bằng 0; một nhóm liền, hoặc nhóm
 * đầu 1-3 số rồi các nhóm đúng 3 số cùng MỘT dấu chấm/phẩy/cách; tối đa 13 số) có từ chỉ tiền ngay
 * trước ("giá", "phí", "tổng"…) hoặc đơn vị ngay sau (đ, ₫, đồng, vnd, nghìn, ngàn, triệu, tỷ),
 * VÀ không có từ chỉ giấy tờ (CMND, CCCD, căn cước, hộ chiếu…) đứng trước.
 * Dãy chấm/phẩy kiểu tiền ≤ 12 số không bắt đầu bằng 0 ("1.500.000.000") là MỘT số, không bị cắt.
 *
 * Giới hạn đã biết (ghi vào báo cáo):
 * - Thiên về che thừa: các số nhỏ đứng sát nhau có thể gộp thành 9/12 số và bị che ("ngày 2/3
 *   0912345678" che cả ngày); giá tiền không có từ chỉ tiền ("1 500 000 000") bị che một phần;
 *   "999999999k" bị che vì "k" cũng là viết tắt của "không".
 * - Bỏ lọt có chủ đích: CMND 9 số không bắt đầu bằng 0 đứng ngay sau "giá/phí/tổng…" hoặc ngay
 *   trước đơn vị tiền, khi không có từ chỉ giấy tờ phía trước.
 * - Ngoài phạm vi: số viết bằng chữ ("không chín một hai…"), email né định dạng ("an [at] x
 *   [dot] com"), ký tự phân cách lạ ngoài danh sách trên (ví dụ "·", "•"), họ tên không có cụm dẫn.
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

/** Ký tự định dạng vô hình (zero-width space/joiner, soft hyphen, BOM, bidi…). */
const INVISIBLE = /\p{Cf}/gu;
/** Các loại gạch ngang (hyphen, en/em dash, minus…) → "-". */
const DASHES = /[‐-―−⸺⸻﹘﹣－]/gu;

/**
 * Chuẩn hóa văn bản giống hệt bước đầu của maskPii. Dùng để kiểm trần độ dài trên đúng chuỗi sẽ
 * được che (trước khi thay bằng ký hiệu giữ chỗ).
 */
export function normalizeForMasking(input: string): string {
  return input.normalize("NFKC").replace(INVISIBLE, "").replace(DASHES, "-");
}

// Lookbehind: email chỉ bắt đầu ở ranh giới, nên chuỗi dài không có "@" hợp lệ ("1.1.1.…")
// được quét tuyến tính thay vì thử lại từ mọi vị trí (bậc hai).
const EMAIL =
  /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;

// Chạy trước phần số để "C1234567" không bị gom vào cụm số.
const PASSPORT = /(?<![\p{L}\d])[A-Za-z]\d{7}(?![\p{L}\d])/gu;

/** Cụm số: nhóm chữ số nối bởi tối đa 6 ký tự phân cách. */
const DIGIT_CLUSTER = /\d+(?:[ \t._,/\-()+]{1,6}\d+)*/g;
const DIGIT_GROUP = /\d+/g;

/** Trần chữ số của một đoạn nhiều nhóm (0084 + 10 số). */
const MAX_SEGMENT_DIGITS = 14;
/** Trần chữ số của một dãy số tiền (≤ 9.999 tỷ đồng). */
const MAX_AMOUNT_DIGITS = 13;
/** Dãy chấm/phẩy kiểu tiền đến 12 số được coi là một số duy nhất. */
const MAX_ATOMIC_DIGITS = 12;

// Ngữ cảnh tiền tệ (nit review: không che nhầm giá tiền).
const MONEY_BEFORE =
  /(?:giá|phí|tổng|tiền|thanh\s+toán|hoàn|trả|số\s+dư|chi\s+phí|doanh\s+thu)(?:\s+vé)?\s*(?:là|:|=)?\s*$/iu;
// Đơn vị là từ trọn vẹn: "đ" không khớp đầu "đã/đổi/được" và không phải "đ/c" (địa chỉ).
// Không nhận "k": trong tin nhắn "k" thường là "không" (review lần chạy 3, N-A).
const MONEY_AFTER =
  /^\s*(?:₫|(?:đồng(?!\s*ý)|đ|vnđ|vnd|nghìn|ngàn|triệu|tỷ|tỉ)(?![\p{L}\p{M}\d/]))/iu;
// Từ chỉ giấy tờ đứng trước (không cách bởi chữ số) → luôn che, kể cả khi có đơn vị tiền phía sau.
const ID_CUE_BEFORE =
  /(?:cmnd|cccd|cmt|căn\s+cước|chứng\s+minh|hộ\s+chiếu|passport|định\s+danh|giấy\s+tờ)[^\d\n]{0,24}$/iu;

interface Group {
  digits: string;
  start: number;
  end: number;
  /** Chuỗi phân cách đứng TRƯỚC nhóm này trong cụm ("" với nhóm đầu). */
  sep: string;
}

type NumberKind = "phone" | "id_number";

/** Phân loại một đoạn theo tổng chữ số; null nếu không phải PII. */
function classifyDigits(digits: string, groupCount: number): NumberKind | null {
  const intl = /^(?:00)?84(\d+)$/.exec(digits);
  if (intl) {
    const rest = intl[1].startsWith("0") ? intl[1].slice(1) : intl[1];
    if (rest.length === 9 || rest.length === 10) return "phone";
  }
  if (digits.length === 12) return "id_number";
  if (/^0\d{9,10}$/.test(digits)) return "phone";
  if (digits.length === 9) return "id_number";
  if (groupCount === 1 && digits.length >= 13) return "id_number";
  return null;
}

function sepKind(sep: string): "." | "," | " " | null {
  if (sep === "." || sep === ",") return sep;
  return /^[ \t]+$/.test(sep) ? " " : null;
}

/**
 * Điểm kết thúc (không gồm) của dãy kiểu tiền bắt đầu tại nhóm i, hoặc -1.
 * Với dấu chấm/phẩy, dãy phải là TRỌN chuỗi nối bằng dấu đó: không bắt đầu giữa chuỗi
 * ("0912.345.678" không chứa dãy "345.678") và không dừng giữa chuỗi.
 */
function amountRunEnd(groups: Group[], i: number, maxDigits: number, kinds: string): number {
  const head = groups[i];
  if (head.digits.startsWith("0") || head.digits.length > maxDigits) return -1;
  const punct = (k: string | null): boolean => k === "." || k === ",";
  if (i > 0 && punct(sepKind(head.sep))) return -1;
  let j = i + 1;
  let total = head.digits.length;
  const kind = j < groups.length ? sepKind(groups[j].sep) : null;
  if (head.digits.length <= 3 && kind !== null && kinds.includes(kind)) {
    while (j < groups.length && sepKind(groups[j].sep) === kind && groups[j].digits.length === 3) {
      total += 3;
      // Dừng sớm: vòng lặp bị chặn bởi maxDigits, không chạy hết cụm dài (tránh O(n²)).
      if (total > maxDigits) return -1;
      j += 1;
    }
  }
  const next = j < groups.length ? sepKind(groups[j].sep) : null;
  if (punct(next) && (j > i + 1 ? next === kind : true)) return -1;
  return j;
}

function isMoneyContext(text: string, start: number, end: number): boolean {
  const before = text.slice(Math.max(0, start - 40), start);
  if (ID_CUE_BEFORE.test(before)) return false;
  return MONEY_BEFORE.test(before) || MONEY_AFTER.test(text.slice(end, end + 12));
}

interface Segment {
  from: number;
  /** Chỉ số nhóm cuối (gồm). */
  to: number;
  kind: NumberKind;
}

/**
 * Quy hoạch động trên các nhóm của một cụm: chọn các đoạn liền nhau, không chồng lấn, sao cho
 * tổng chữ số bị che lớn nhất. `allowed` loại các đoạn thuộc ngoại lệ (tiền tệ, mảnh của số lớn)
 * NGAY trong lúc chọn, nên ngoại lệ không bao giờ làm mất một cách chia che được PII khác.
 */
function bestSegments(
  groups: Group[],
  allowed: (from: number, to: number, kind: NumberKind) => boolean,
): Segment[] {
  const n = groups.length;
  const best: number[] = new Array<number>(n + 1).fill(0);
  const choice: Array<Segment | null> = new Array<Segment | null>(n + 1).fill(null);
  for (let i = n - 1; i >= 0; i -= 1) {
    best[i] = best[i + 1];
    let digits = "";
    for (let j = i; j < n; j += 1) {
      digits += groups[j].digits;
      if (j > i && digits.length > MAX_SEGMENT_DIGITS) break;
      const kind = classifyDigits(digits, j - i + 1);
      if (kind && digits.length + best[j + 1] > best[i] && allowed(i, j, kind)) {
        best[i] = digits.length + best[j + 1];
        choice[i] = { from: i, to: j, kind };
      }
    }
  }
  const out: Segment[] = [];
  for (let i = 0; i < n;) {
    const seg = choice[i];
    if (seg) {
      out.push(seg);
      i = seg.to + 1;
    } else {
      i += 1;
    }
  }
  return out;
}

interface Replacement {
  start: number;
  end: number;
  kind: NumberKind;
}

function numberReplacements(text: string): Replacement[] {
  const out: Replacement[] = [];
  for (const cluster of text.matchAll(DIGIT_CLUSTER)) {
    const base = cluster.index ?? 0;
    const groups: Group[] = [];
    let prevEnd = base;
    for (const m of cluster[0].matchAll(DIGIT_GROUP)) {
      const start = base + (m.index ?? 0);
      groups.push({
        digits: m[0],
        start,
        end: start + m[0].length,
        sep: groups.length === 0 ? "" : text.slice(prevEnd, start),
      });
      prevEnd = start + m[0].length;
    }

    // Số định dạng kiểu tiền bằng chấm/phẩy (≤ 12 số, ví dụ "1.500.000.000"): ghi lại phạm vi
    // [đầu, cuối) để không che MẢNH của nó (che trọn nếu cả số là PII, ví dụ "123.456.789").
    const unitOf: number[] = new Array<number>(groups.length).fill(-1);
    const units: Array<[number, number]> = [];
    for (let i = 0; i < groups.length;) {
      const end = amountRunEnd(groups, i, MAX_ATOMIC_DIGITS, ".,");
      if (end > i + 1) {
        for (let k = i; k < end; k += 1) unitOf[k] = units.length;
        units.push([i, end - 1]);
        i = end;
      } else {
        i += 1;
      }
    }

    // Dãy số tiền có ngữ cảnh tiền tệ (không áp dụng nếu cả cụm đứng sau từ chỉ giấy tờ).
    // moneyPrefix[k] = số nhóm thuộc một dãy tiền trong [0, k): kiểm "chạm dãy tiền" trong O(1).
    const idCue = ID_CUE_BEFORE.test(text.slice(Math.max(0, base - 40), base));
    const inMoney: boolean[] = new Array<boolean>(groups.length).fill(false);
    if (!idCue) {
      for (let i = 0; i < groups.length; i += 1) {
        const end = amountRunEnd(groups, i, MAX_AMOUNT_DIGITS, ". ,");
        if (end < 0) continue;
        // Dãy < 9 số không chứa nổi một số định danh: bỏ qua để không chặn cách chia đúng.
        let digits = 0;
        for (let k = i; k < end; k += 1) digits += groups[k].digits.length;
        if (digits >= 9 && isMoneyContext(text, groups[i].start, groups[end - 1].end)) {
          for (let k = i; k < end; k += 1) inMoney[k] = true;
        }
      }
    }
    const moneyPrefix: number[] = [0];
    for (const flag of inMoney)
      moneyPrefix.push(moneyPrefix[moneyPrefix.length - 1] + (flag ? 1 : 0));

    const allowed = (from: number, to: number, kind: NumberKind): boolean => {
      // Mảnh của số định dạng kiểu tiền: mọi nhóm thuộc các số đó nhưng không trùng trọn một số.
      let inUnits = true;
      for (let k = from; k <= to && inUnits; k += 1) inUnits = unitOf[k] >= 0;
      if (inUnits) {
        const [a, b] = units[unitOf[from]];
        if (!(a === from && b === to)) return false;
      }
      // Số định danh và dãy tiền (SĐT luôn được che):
      // - bắt đầu TRONG dãy tiền → là số tiền hoặc mảnh của nó ("9 000 000 000"), không che;
      // - bắt đầu ngoài, không phải số 0 đầu, nhưng chạm dãy tiền → không được "mượn" chữ số của
      //   số tiền để ghép đoạn rồi bỏ dở PII bên cạnh;
      // - bắt đầu ngoài bằng số 0 (CCCD "031-768613216 vnd") → vẫn che.
      if (kind !== "id_number") return true;
      if (inMoney[from]) return false;
      return groups[from].digits.startsWith("0") || moneyPrefix[to + 1] - moneyPrefix[from] === 0;
    };

    for (const seg of bestSegments(groups, allowed)) {
      let start = groups[seg.from].start;
      // SĐT quốc tế: nuốt luôn "+", "(+" hoặc "(" đứng ngay trước "84".
      if (seg.kind === "phone" && groups[seg.from].digits.startsWith("84")) {
        const prefix = /(?:\(\s*\+?\s*|\+\s*)$/.exec(text.slice(Math.max(0, start - 4), start));
        if (prefix) start -= prefix[0].length;
      }
      out.push({ start, end: groups[seg.to].end, kind: seg.kind });
    }
  }
  return out;
}

function maskNumbers(text: string, counts: Record<PiiKind, number>): string {
  let out = "";
  let cursor = 0;
  for (const r of numberReplacements(text)) {
    out += text.slice(cursor, r.start) + PII_TOKENS[r.kind];
    cursor = r.end;
    counts[r.kind] += 1;
  }
  return out + text.slice(cursor);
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

function replaceCounting(
  text: string,
  pattern: RegExp,
  replacement: (cue: string) => string,
): { text: string; count: number } {
  let count = 0;
  const out = text.replace(pattern, (_match: string, ...rest: unknown[]) => {
    count += 1;
    const cue = typeof rest[0] === "string" ? rest[0] : "";
    return replacement(cue);
  });
  return { text: out, count };
}

export function maskPii(input: string): MaskResult {
  let text = normalizeForMasking(input);
  const counts: Record<PiiKind, number> = { email: 0, phone: 0, id_number: 0, name: 0 };

  const regexSteps: ReadonlyArray<[PiiKind, RegExp, (cue: string) => string]> = [
    ["email", EMAIL, () => PII_TOKENS.email],
    ["id_number", PASSPORT, () => PII_TOKENS.id_number],
  ];
  for (const [kind, pattern, replacement] of regexSteps) {
    const result = replaceCounting(text, pattern, replacement);
    text = result.text;
    counts[kind] += result.count;
  }
  text = maskNumbers(text, counts);
  for (const pattern of [EXPLICIT_NAME, WEAK_NAME]) {
    const result = replaceCounting(text, pattern, (cue) => `${cue}${PII_TOKENS.name}`);
    text = result.text;
    counts.name += result.count;
  }
  return { text, counts };
}

export function totalMasked(counts: Record<PiiKind, number>): number {
  return counts.email + counts.phone + counts.id_number + counts.name;
}
