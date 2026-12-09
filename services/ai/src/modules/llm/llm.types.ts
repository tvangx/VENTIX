/**
 * Danh sách TRẮNG nhãn mục đích (metric, llm_usage.purpose). Nhãn là hằng số do code đặt,
 * không bao giờ chứa dữ liệu người dùng. Thêm tính năng mới thì thêm nhãn ở đây
 * (DB chỉ kiểm định dạng/độ dài, xem migration ai_review_fixes).
 */
export const AI_PURPOSES = [
  "chat",
  "intent",
  "search-parse",
  "query-embed",
  "kb-index",
  "item-index",
  "description-draft",
  "sales-summary",
  "eval",
  "smoke",
] as const;

export type AiPurpose = (typeof AI_PURPOSES)[number];

const PURPOSE_SET: ReadonlySet<string> = new Set(AI_PURPOSES);

/** Chặn ở runtime cả khi caller ép kiểu: nhãn lạ không được vào metric hay DB. */
export function assertAiPurpose(purpose: string): asserts purpose is AiPurpose {
  if (!PURPOSE_SET.has(purpose)) throw new Error(`unknown AI purpose label`);
}

export interface LlmRequest {
  /** Nhãn mục đích trong danh sách trắng AI_PURPOSES. */
  purpose: AiPurpose;
  /** Chỉ thị hệ thống do service viết (file prompt có phiên bản ở AI-06). */
  system: string;
  /** Văn bản gửi đi; client luôn che PII lại trước khi gửi. */
  prompt: string;
  maxOutputTokens?: number;
  temperature?: number;
}

export interface LlmResult {
  text: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
}

/** Kết quả thô từ adapter; không gồm độ trễ (do lớp bọc đo). */
export interface ProviderOutput {
  text: string;
  inputTokens: number;
  outputTokens: number;
  /** true khi API không trả usage và số token là ước lượng. */
  tokensEstimated: boolean;
}

/**
 * Adapter nhà cung cấp. Hợp đồng: KHÔNG truyền tool/function cho model (LLM không được gọi
 * công cụ, ADR-0026 quyết định 7); tôn trọng `signal`; ném ProviderHttpError cho lỗi HTTP.
 */
export interface LlmProvider {
  readonly name: string;
  readonly model: string;
  generate(request: LlmRequest, signal: AbortSignal): Promise<ProviderOutput>;
}

/** Điểm vào duy nhất cho code nghiệp vụ. */
export interface LlmClient {
  readonly model: string;
  generate(request: LlmRequest): Promise<LlmResult>;
}

/** Ước lượng thô ~4 ký tự/token, dùng cho kiểm tra ngân sách trước khi gọi. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}
