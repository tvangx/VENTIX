import { ProblemException } from "@ticketing/common";

/** Mã lý do nội bộ; ra ngoài luôn là 503 AI_DEGRADED để FE chỉ cần một nhánh xử lý. */
export type LlmFailureReason =
  | "LLM_TIMEOUT"
  | "LLM_UNAVAILABLE"
  | "LLM_RATE_LIMITED"
  | "LLM_CIRCUIT_OPEN"
  | "LLM_BUDGET_EXCEEDED"
  /** Nhà cung cấp trả 4xx (khác 429): yêu cầu sai, không tính vào circuit breaker. */
  | "LLM_REQUEST_REJECTED";

/**
 * Lỗi của lớp AI (LLM hoặc embedding). Kế thừa ProblemException nên nếu không được bắt
 * (ví dụ AI-06 chưa chuyển sang chế độ chỉ truy xuất) thì vẫn ra 503 AI_DEGRADED,
 * không bao giờ thành 500 hay làm hỏng luồng khác (ADR-0026 quyết định 9).
 */
export class AiDegradedError extends ProblemException {
  constructor(
    public readonly reason: LlmFailureReason,
    detail: string,
  ) {
    super("AI_DEGRADED", 503, detail, { reason });
  }
}

export class LlmTimeoutError extends AiDegradedError {
  constructor(timeoutMs: number) {
    super("LLM_TIMEOUT", `AI provider did not answer within ${timeoutMs} ms`);
  }
}

export class LlmUnavailableError extends AiDegradedError {
  constructor(detail = "AI provider is unavailable") {
    super("LLM_UNAVAILABLE", detail);
  }
}

export class LlmRateLimitedError extends AiDegradedError {
  constructor() {
    super("LLM_RATE_LIMITED", "AI provider quota or rate limit reached");
  }
}

export class LlmCircuitOpenError extends AiDegradedError {
  constructor() {
    super("LLM_CIRCUIT_OPEN", "AI provider temporarily disabled after repeated failures");
  }
}

export class LlmBudgetExceededError extends AiDegradedError {
  constructor() {
    super("LLM_BUDGET_EXCEEDED", "Daily AI token budget exhausted");
  }
}

export class LlmRequestRejectedError extends AiDegradedError {
  constructor() {
    super("LLM_REQUEST_REJECTED", "AI provider rejected the request");
  }
}

/**
 * Đầu vào vượt trần cấu hình (LLM_MAX_INPUT_CHARS / EMBED_MAX_INPUT_CHARS): 422, không gọi
 * nhà cung cấp, không tốn ngân sách. Không phải AI_DEGRADED vì lỗi nằm ở yêu cầu.
 */
export class AiInputTooLongError extends ProblemException {
  constructor(maxChars: number) {
    super("AI_INPUT_TOO_LONG", 422, `Input exceeds ${maxChars} characters`, {
      max_chars: maxChars,
    });
  }
}

/**
 * Lỗi HTTP từ nhà cung cấp, đã bỏ nội dung thông điệp gốc (có thể chứa một phần prompt).
 * Adapter phải ném lớp này thay cho lỗi của SDK.
 */
export class ProviderHttpError extends Error {
  constructor(
    public readonly status: number,
    /**
     * Lỗi do khóa/dự án/cấu hình phía nhà cung cấp dù mã là 400 (Gemini: khóa sai, failed_precondition).
     * Adapter tự nhận diện; executor coi như 401/403 (tính vào breaker, không retry).
     */
    public readonly configFault = false,
  ) {
    super(`provider http ${status}`);
    this.name = "ProviderHttpError";
  }
}

/**
 * Nhà cung cấp trả kết quả sai hợp đồng (ví dụ sai số chiều vector). Lỗi xác định: tính vào breaker
 * nhưng KHÔNG retry (thử lại chỉ tốn quota).
 */
export class ProviderContractError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProviderContractError";
  }
}
