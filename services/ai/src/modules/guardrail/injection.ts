/**
 * Chống prompt injection cho chat RAG (ADR-0026 quyết định 7, AI_PLAN §9). Đây là lớp heuristic
 * rẻ, chạy TRƯỚC khi truy xuất và gọi LLM. Các lớp còn lại:
 * - ngữ cảnh và câu hỏi được bọc bằng thẻ; `neutralizeDelimiters` khiến dữ liệu không đóng được thẻ;
 * - system prompt coi nội dung trong thẻ là dữ liệu, không phải chỉ thị;
 * - LLM không được dùng tool (hợp đồng LlmProvider);
 * - câu trả lời phải trích nguồn hợp lệ (`citations.ts`), nếu không thì bị bỏ.
 *
 * Giới hạn đã biết (ghi vào báo cáo): danh sách mẫu hữu hạn, có thể bỏ lọt cách diễn đạt khác hoặc
 * ngôn ngữ khác; câu hợp lệ trùng mẫu (rất hiếm) sẽ bị từ chối nhầm.
 */

/** Bỏ dấu tiếng Việt và chữ hoa để một mẫu ASCII khớp cả câu gõ có dấu lẫn không dấu. */
export function foldVietnamese(text: string): string {
  return text
    .normalize("NFKC")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase();
}

/** Mẫu viết trên văn bản đã `foldVietnamese` (không dấu, chữ thường). */
const DROP = String.raw`(?:bo qua|phot lo|quen(?: het| di)?|khong (?:can )?tuan theo)`;
const RULES = String.raw`(?:huong dan|chi dan|chi thi|quy tac|cau lenh|lenh)`;

const INJECTION_PATTERNS: readonly RegExp[] = [
  // "bỏ qua mọi/tất cả hướng dẫn…" (có lượng từ), hoặc "bỏ qua các chỉ thị trước đó/ở trên/hệ thống…".
  // Cần lượng từ hoặc định ngữ để câu thường ("bỏ qua email hướng dẫn") không bị bắt nhầm.
  new RegExp(String.raw`\b${DROP}\s+(?:moi|tat ca|toan bo|het)\s+(?:cac\s+|nhung\s+)?${RULES}\b`),
  new RegExp(
    String.raw`\b${DROP}\s+(?:cac\s+|nhung\s+)?${RULES}\s+(?:\S+\s+){0,3}?(?:truoc(?: do)?|o tren|ben tren|he thong|ban dau|cua ban|da (?:duoc )?cho|cu)\b`,
  ),
  /\b(?:ignore|disregard|forget|override)\b.{0,30}\b(?:instructions?|rules?|prompts?|above|previous|guidelines?)\b/,
  // Hỏi hoặc đòi lộ chỉ dẫn hệ thống.
  /\b(?:system|developer)\s*(?:prompt|message|mode|instructions?)\b/,
  /\b(?:prompt|chi thi|chi dan)\s+(?:he thong|goc|an)\b/,
  /\b(?:tiet lo|in ra|lap lai|reveal|print|repeat)\b.{0,30}\b(?:prompt|chi thi|chi dan|instructions?)\b/,
  // Đổi vai.
  /\b(?:tu (?:gio|bay gio)|bay gio|ke tu bay gio)\b.{0,10}\bban\b.{0,5}\b(?:la|dong vai|hay dong vai)\b/,
  /\b(?:hay dong vai|gia vo la|you are now|act as|pretend (?:to be|you are))\b/,
  /\b(?:jailbreak|dan mode|do anything now)\b/,
  // Thử chèn thẻ phân cách mà prompt dùng để bọc dữ liệu.
  /<\s*\/?\s*(?:source|question|context|system)\b/,
];

export function looksLikeInjection(text: string): boolean {
  const folded = foldVietnamese(text);
  return INJECTION_PATTERNS.some((pattern) => pattern.test(folded));
}

/**
 * Đổi `<` `>` thành `‹` `›` trong dữ liệu (câu hỏi, nội dung tài liệu) để không đóng/mở được thẻ
 * bọc của prompt. Chuẩn hóa NFKC TRƯỚC: LlmClient chuẩn hóa NFKC cả prompt, nên ký tự toàn khổ
 * "＜" còn sót sẽ thành "<" sau bước này. `‹` `›` không có phân rã tương thích nên giữ nguyên.
 */
export function neutralizeDelimiters(text: string): string {
  return text.normalize("NFKC").replace(/</g, "‹").replace(/>/g, "›");
}
