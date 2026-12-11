import { PII_TOKENS } from "../guardrail/pii";
import { foldVietnamese } from "../guardrail/injection";
import type { RetrievedChunk } from "../kb/kb-retriever";

/** Ý định theo đặc tả UC-16 (`docs/specs/ai-uc-06-16.md`, mở rộng AI-19 thêm `EVENT_INFO`). */
export type ChatIntent = "PUBLIC_FAQ" | "EVENT_INFO" | "PERSONAL_ORDER" | "OUT_OF_SCOPE";

const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/;
/** Đại từ sở hữu hoặc "tôi đã mua…": câu nói về dữ liệu của chính người hỏi. */
const POSSESSIVE =
  /\b(?:cua (?:toi|minh|em|tui|tao)|(?:toi|minh|em|tui) (?:da |vua )?(?:mua|dat|thanh toan)|my (?:orders?|tickets?|bookings?))\b/;
const RECORD = /\b(?:don(?: hang)?|ve|order|ticket|booking|ma don)\b/;
/** Từ chỉ việc tra cứu một bản ghi cụ thể (trạng thái, ở đâu, chưa…), khác câu hỏi chính sách. */
const LOOKUP =
  /\b(?:dau|trang thai|tinh trang|chua|kiem tra|tra cuu|xem|bao gio|khi nao|status|where)\b/;
/** Người hỏi tự tra cứu bản ghi dù không dùng đại từ sở hữu: "tôi muốn kiểm tra đơn hàng". */
// "xem" chỉ đi với "đơn hàng": "em muốn xem vé sự kiện X còn không" là câu hỏi còn vé, không phải A3.
const FIRST_PERSON_LOOKUP =
  /\b(?:toi|minh|em|tui)\b.{0,20}\b(?:(?:kiem tra|tra cuu)\b.{0,20}\b(?:don(?: hang)?|ve|order|ticket)|xem\b.{0,20}\b(?:don hang|order))\b/;
/** Câu tiếng Việt tự nhiên hỏi vé/đơn đang sở hữu: "tôi đang có vé nào", "mình có những vé nào", "liệt kê vé của tôi". */
const FIRST_PERSON_OWNED =
  /\b(?:toi|minh|em|tui)\s+(?:hien\s+|dang\s+)?co\s+(?:nhung\s+|cac\s+|may\s+|bao nhieu\s+)?(?:ve|don(?:\s+hang)?)\b/;
const LIST_MY_RECORDS =
  /\b(?:liet ke|danh sach|xem)\s+(?:cac\s+|tat ca\s+|nhung\s+)?(?:ve|don(?:\s+hang)?)\s+(?:cua\s+(?:toi|minh|em|tui)|da\s+(?:mua|dat))\b/;
/** Câu hỏi hướng dẫn chung về vị trí/cách dùng vé điện tử (FAQ adr-0007), không phải tra cứu bản ghi. */
const TICKET_GUIDE_QUESTION =
  /\b(?:hien thi o dau|nam o dau|xem o dau|mo o dau|dung the nao|su dung the nao|ve dien tu|ma qr)\b/;
const EXPLICIT_LOOKUP = /\b(?:kiem tra|tra cuu)\b/;

/**
 * Luật từ khóa nhận ra câu hỏi về đơn/vé CỦA người hỏi (A3). Đúng khi có mã UUID, hoặc "tôi + tra
 * cứu + đơn/vé", hoặc hỏi danh sách vé/đơn đang có, hoặc đủ ba dấu hiệu sở hữu + bản ghi + tra cứu;
 * nhờ vậy câu hỏi chính sách như "vé của tôi có được hoàn tiền không" hay hướng dẫn "vé điện tử của
 * tôi hiển thị ở đâu" vẫn đi đường FAQ. Các ý định còn lại do router/độ tin cậy truy xuất quyết định.
 *
 * Gọi trên câu GỐC (chưa che PII): maskPii biến các cụm số của UUID thành `[ID_NUMBER]` nên mã đơn
 * sẽ không còn nhận ra được (review AI-06). Hàm chỉ trả boolean, không giữ hay ghi văn bản gốc.
 */
export function isPersonalOrderQuestion(text: string): boolean {
  const folded = foldVietnamese(text);
  if (UUID.test(folded)) return true;
  if (FIRST_PERSON_LOOKUP.test(folded)) return true;
  if (TICKET_GUIDE_QUESTION.test(folded) && !EXPLICIT_LOOKUP.test(folded)) return false;
  if (FIRST_PERSON_OWNED.test(folded) || LIST_MY_RECORDS.test(folded)) return true;
  return POSSESSIVE.test(folded) && RECORD.test(folded) && LOOKUP.test(folded);
}

/** Dấu hiệu câu hỏi liên quan đến thông tin chi tiết một sự kiện (AI-19). */
const EVENT_QUESTION_HINT =
  /\b(?:su kien|kien nay|chuong trinh|show|concert|dem nhac|dai nhac hoi|to chuc|dien ra|may gio|dia diem|o dau|suc chua|hang ve|loai ve|gia ve|bao nhieu tien|ca si|nghe si|bieu dien|mo ta|noi dung|lightstick|ao thun|merch|ban ao)\b/;

/** Gợi ý nhanh xem câu hỏi (không có event_id) có khả năng hỏi thông tin một sự kiện cụ thể không. */
export function mightAskAboutEvent(text: string): boolean {
  return EVENT_QUESTION_HINT.test(foldVietnamese(text));
}

/**
 * Hư từ tiếng Việt (giữ dấu, vì tsvector `simple` không bỏ dấu) không mang nội dung để tính độ phủ.
 * Giữ các từ có nghĩa nghiệp vụ như "vé", "giờ", "hoàn", "tiền".
 */
const STOPWORDS: ReadonlySet<string> = new Set([
  "tôi", "mình", "em", "anh", "chị", "bạn", "tui", "ad", "shop",
  "có", "không", "là", "thì", "mà", "của", "và", "với", "các", "những", "một",
  "được", "bị", "cho", "này", "đó", "kia", "nào", "gì", "sao", "bao", "nhiêu",
  "thế", "như", "khi", "nếu", "để", "ở", "tại", "trong", "ra", "vào",
  "đã", "đang", "sẽ", "rồi", "nhé", "ạ", "ơi", "vậy", "hả", "à", "ừ", "mấy",
  "làm", "cần", "phải", "muốn", "hỏi", "xin", "giúp", "hay", "hoặc", "nhưng",
  "vì", "nên", "lại", "còn", "cũng", "rất", "quá", "thể", "ai", "đâu", "chưa", "thôi",
]); // prettier-ignore

const PII_PLACEHOLDER = new RegExp(
  Object.values(PII_TOKENS)
    .map((token) => token.replace(/[[\]]/g, "\\$&"))
    .join("|"),
  "g",
);

/** Tách từ giống `lexicalQuery` của KB: NFC, chữ thường, chỉ giữ chữ và số Unicode. */
function terms(text: string): string[] {
  return text
    .normalize("NFC")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((term) => term.length > 0);
}

/** Từ nội dung (không trùng) của câu hỏi; ký hiệu PII đã che không tính. */
export function contentTerms(question: string): string[] {
  return [...new Set(terms(question.replace(PII_PLACEHOLDER, " ")))].filter(
    (term) => !STOPWORDS.has(term),
  );
}

/**
 * Số từ nội dung tối thiểu để tín hiệu từ khóa được tính: câu một từ ("vé?") khớp 100% với gần như
 * mọi đoạn nên không nói lên mức liên quan (review AI-06). Câu ngắn như vậy chỉ qua được bằng cosine.
 */
export const MIN_LEXICAL_TERMS = 2;

/** Tỷ lệ từ nội dung của câu hỏi có mặt trong đoạn tài liệu (0..1); 0 nếu câu hỏi quá ít từ nội dung. */
export function lexicalCoverage(questionTerms: readonly string[], chunkText: string): number {
  if (questionTerms.length < MIN_LEXICAL_TERMS) return 0;
  const chunkTerms = new Set(terms(chunkText));
  const hit = questionTerms.filter((term) => chunkTerms.has(term)).length;
  return hit / questionTerms.length;
}

export interface ConfidenceThresholds {
  /** Cosine tối thiểu của nhánh vector (CHAT_MIN_VECTOR_SCORE). */
  minVectorScore: number;
  /** Độ phủ từ khóa tối thiểu (CHAT_MIN_LEXICAL_COVERAGE). */
  minLexicalCoverage: number;
}

export interface ConfidenceAssessment {
  /** Cosine cao nhất trong các đoạn đã truy xuất; null khi chỉ có tsvector (Embedder lỗi). */
  vectorScore: number | null;
  /** Độ phủ từ khóa cao nhất trong các đoạn đã truy xuất. */
  lexicalCoverage: number;
  /** max(vector/τv, lexical/τl): ≥ 1 nghĩa là đạt ít nhất một ngưỡng. */
  confidence: number;
  passed: boolean;
}

const round4 = (value: number): number => Math.round(value * 10_000) / 10_000;

/**
 * Ngưỡng từ chối (A1, A2). RRF chỉ là thứ hạng, không đo được mức liên quan tuyệt đối, nên dùng hai
 * tín hiệu thô: cosine của nhánh vector, hoặc độ phủ từ khóa (khi Embedder lỗi chỉ còn tín hiệu này).
 * Đạt khi ÍT NHẤT MỘT tín hiệu vượt ngưỡng của nó.
 */
export function assessConfidence(
  question: string,
  chunks: readonly RetrievedChunk[],
  thresholds: ConfidenceThresholds,
): ConfidenceAssessment {
  const questionTerms = contentTerms(question);
  let vectorScore: number | null = null;
  let coverage = 0;
  for (const chunk of chunks) {
    if (chunk.vector_score !== null) vectorScore = Math.max(vectorScore ?? -1, chunk.vector_score);
    const text = `${chunk.title} ${chunk.heading ?? ""} ${chunk.content}`;
    coverage = Math.max(coverage, lexicalCoverage(questionTerms, text));
  }
  const confidence = Math.max(
    vectorScore === null ? 0 : vectorScore / thresholds.minVectorScore,
    coverage / thresholds.minLexicalCoverage,
  );
  return {
    vectorScore: vectorScore === null ? null : round4(vectorScore),
    lexicalCoverage: round4(coverage),
    confidence: round4(confidence),
    passed: confidence >= 1,
  };
}
