import { ProblemException } from "@ticketing/common";

/** Mã lý do nội bộ; ra ngoài luôn là 503 AI_DEGRADED để FE chỉ cần một nhánh xử lý. */
export type LlmFailureReason =
  | "LLM_TIMEOUT"
  | "LLM_UNAVAILABLE"
  | "LLM_RATE_LIMITED"
  | "LLM_CIRCUIT_OPEN"
  | "LLM_BUDGET_EXCEEDED";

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

/**
 * Lỗi HTTP từ nhà cung cấp, đã bỏ nội dung thông điệp gốc (có thể chứa một phần prompt).
 * Adapter phải ném lớp này thay cho lỗi của SDK.
 */
export class ProviderHttpError extends Error {
  constructor(public readonly status: number) {
    super(`provider http ${status}`);
    this.name = "ProviderHttpError";
  }
}
