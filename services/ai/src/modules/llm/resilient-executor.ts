import type { Logger } from "@ticketing/common";
import { CircuitBreaker } from "./circuit-breaker";
import {
  AiDegradedError,
  LlmBudgetExceededError,
  LlmCircuitOpenError,
  LlmRateLimitedError,
  LlmRequestRejectedError,
  LlmTimeoutError,
  LlmUnavailableError,
  ProviderContractError,
  ProviderHttpError,
} from "./llm.errors";
import { AiPurpose, assertAiPurpose, ProviderOutput } from "./llm.types";
import { startOfUtcDay, UsageStatus, UsageStore } from "./usage-store";

export interface RetryOptions {
  /** Số lần thử lại tối đa sau lần đầu (0 = không retry). */
  maxRetries: number;
  /** Trễ cơ sở cho backoff lũy thừa. */
  baseDelayMs: number;
  /** Trần trễ của một lần chờ. */
  maxDelayMs: number;
}

export interface ExecutorOptions {
  provider: string;
  model: string;
  timeoutMs: number;
  dailyTokenBudget: number;
  breaker: CircuitBreaker;
  usage: UsageStore;
  logger: Logger;
  retry: RetryOptions;
  now?: () => number;
  /** [0,1) cho jitter; tiêm vào để test xác định. */
  random?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface ExecutionMetricsSink {
  observe(entry: {
    provider: string;
    purpose: string;
    status: UsageStatus;
    reason?: string;
    latencyMs: number;
    inputTokens: number;
    outputTokens: number;
  }): void;
}

export interface ExecuteSpec {
  purpose: AiPurpose;
  /** Ước lượng token đầu vào (sau khi che PII). */
  estimatedInputTokens: number;
  /** Trần token đầu ra của lượt gọi (0 với embedding). */
  maxOutputTokens: number;
  run(signal: AbortSignal): Promise<ProviderOutput>;
}

class TimeoutSignal extends Error {}

/** Phân loại kết quả một lần thử. */
type AttemptFailure =
  /** 5xx, 429, lỗi mạng: tạm thời, phía nhà cung cấp → được retry, tính vào breaker. */
  | { kind: "transient"; error: AiDegradedError; httpStatus?: number }
  /** Hết thời gian: phía nhà cung cấp, tính vào breaker, KHÔNG retry (đã tốn thời gian và quota). */
  | { kind: "timeout"; error: AiDegradedError }
  /**
   * Lỗi xác định phía nhà cung cấp: khóa sai/bị thu hồi (401, 400 API_KEY_INVALID), hết credit (402),
   * dự án bị chặn (403), model bị gỡ (404), failed_precondition, kết quả sai hợp đồng.
   * Tính vào breaker để ngừng dội nhà cung cấp, KHÔNG retry.
   */
  | { kind: "provider_fault"; error: AiDegradedError; httpStatus?: number }
  /** 4xx khác 429: yêu cầu sai, không phải nhà cung cấp lỗi → không tính vào breaker. */
  | { kind: "rejected"; error: AiDegradedError; httpStatus: number };

/** 401 xác thực, 402 hết credit, 403 bị từ chối quyền, 404 model/tài nguyên không tồn tại. */
const PROVIDER_FAULT_STATUSES = new Set([401, 402, 403, 404]);

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * Bọc mọi lượt gọi nhà cung cấp AI (AI_PLAN §10):
 * trần token/ngày → circuit breaker → (timeout → phân loại → retry có giới hạn, backoff + full jitter)
 * → ghi llm_usage cho TỪNG lần thử.
 * Không bao giờ log prompt hay nội dung trả về; chỉ log nhãn, model, token, độ trễ, mã lỗi.
 */
export class ResilientExecutor {
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  /** Token ước lượng của các lượt đang chạy, chưa có dòng llm_usage. */
  private reservedTokens = 0;

  constructor(
    private readonly options: ExecutorOptions,
    private readonly metrics?: ExecutionMetricsSink,
  ) {
    this.now = options.now ?? Date.now;
    this.random = options.random ?? Math.random;
    this.sleep = options.sleep ?? defaultSleep;
  }

  get circuitState(): CircuitBreaker["state"] {
    return this.options.breaker.state;
  }

  /** Trễ trước lần thử lại thứ `retry` (1-based): full jitter trên backoff lũy thừa. */
  backoffDelay(retry: number): number {
    const { baseDelayMs, maxDelayMs } = this.options.retry;
    const ceiling = Math.min(maxDelayMs, baseDelayMs * 2 ** (retry - 1));
    return Math.floor(this.random() * ceiling);
  }

  async execute(spec: ExecuteSpec): Promise<ProviderOutput & { latencyMs: number }> {
    assertAiPurpose(spec.purpose);
    const estimated = spec.estimatedInputTokens + spec.maxOutputTokens;

    // Ngân sách kiểm TRƯỚC breaker để lượt bị từ chối vì ngân sách không giữ vé half-open.
    if (!(await this.tryReserve(spec.purpose, estimated))) {
      await this.recordSafe(spec.purpose, "REJECTED", 0, 0, 0, false, "LLM_BUDGET_EXCEEDED");
      throw this.reject(spec.purpose, new LlmBudgetExceededError());
    }
    try {
      return await this.runReserved(spec);
    } finally {
      // Nhả chỗ SAU khi dòng llm_usage của lượt này đã được ghi (đếm trùng tạm thời = an toàn).
      this.reservedTokens -= estimated;
    }
  }

  private async runReserved(spec: ExecuteSpec): Promise<ProviderOutput & { latencyMs: number }> {
    const { breaker } = this.options;
    const permit = breaker.tryAcquire();
    if (!permit) {
      await this.recordSafe(spec.purpose, "REJECTED", 0, 0, 0, false, "LLM_CIRCUIT_OPEN");
      throw this.reject(spec.purpose, new LlmCircuitOpenError());
    }

    for (let attempt = 0; ; attempt += 1) {
      const started = this.now();
      const result = await this.attemptOnce(spec);
      const latencyMs = this.now() - started;

      if (result.ok) {
        breaker.onSuccess(permit);
        await this.recordSafe(
          spec.purpose,
          "OK",
          result.output.inputTokens,
          result.output.outputTokens,
          latencyMs,
          result.output.tokensEstimated,
        );
        return { ...result.output, latencyMs };
      }

      const failure = result.failure;
      if (failure.kind === "timeout") {
        // abortSignal chỉ hủy phía client: nhà cung cấp vẫn tính quota → trừ theo ước lượng.
        await this.recordSafe(
          spec.purpose,
          "TIMEOUT",
          spec.estimatedInputTokens,
          spec.maxOutputTokens,
          latencyMs,
          true,
          failure.error.reason,
        );
      } else {
        await this.recordSafe(spec.purpose, "ERROR", 0, 0, latencyMs, false, failure.error.reason);
      }
      this.logFailure(spec.purpose, failure, latencyMs, attempt);

      if (failure.kind === "rejected") {
        breaker.release(permit);
        throw failure.error;
      }
      // Lượt này đã giữ chỗ cho chính nó: chỉ cần mức dùng + mọi chỗ đang giữ còn trong trần.
      const canRetry =
        failure.kind === "transient" &&
        attempt < this.options.retry.maxRetries &&
        (await this.withinBudget(spec.purpose));
      if (!canRetry) {
        breaker.onFailure(permit);
        throw failure.error;
      }
      await this.sleep(this.backoffDelay(attempt + 1));
    }
  }

  private async attemptOnce(
    spec: ExecuteSpec,
  ): Promise<{ ok: true; output: ProviderOutput } | { ok: false; failure: AttemptFailure }> {
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    try {
      const output = await Promise.race([
        spec.run(controller.signal),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(new TimeoutSignal());
          }, this.options.timeoutMs);
        }),
      ]);
      return { ok: true, output };
    } catch (error: unknown) {
      return { ok: false, failure: this.classify(error) };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private classify(error: unknown): AttemptFailure {
    if (error instanceof TimeoutSignal) {
      return { kind: "timeout", error: new LlmTimeoutError(this.options.timeoutMs) };
    }
    if (error instanceof ProviderContractError) {
      return { kind: "provider_fault", error: new LlmUnavailableError() };
    }
    if (error instanceof ProviderHttpError) {
      // Phân loại theo bảng lỗi chính thức của Gemini API (aistudio.google.com/docs/api-errors).
      const { status } = error;
      if (status === 429) {
        return { kind: "transient", error: new LlmRateLimitedError(), httpStatus: status };
      }
      if (error.configFault || PROVIDER_FAULT_STATUSES.has(status)) {
        return { kind: "provider_fault", error: new LlmUnavailableError(), httpStatus: status };
      }
      if (status === 408) {
        return { kind: "transient", error: new LlmUnavailableError(), httpStatus: status };
      }
      if (status >= 400 && status < 500) {
        return { kind: "rejected", error: new LlmRequestRejectedError(), httpStatus: status };
      }
      // 5xx hoặc 0 (lỗi mạng/không rõ).
      return { kind: "transient", error: new LlmUnavailableError(), httpStatus: status };
    }
    // Lỗi không phải HTTP (mạng, adapter): coi là tạm thời phía nhà cung cấp.
    return { kind: "transient", error: new LlmUnavailableError() };
  }

  /**
   * Kiểm-và-giữ-chỗ nguyên tử trong tiến trình: phép so sánh và cộng `reservedTokens` chạy liền nhau
   * sau await (không xen kẽ), nên N lượt đồng thời không cùng thấy "còn ngân sách" (review N4).
   * Giả định một instance ai-service (giống circuit breaker); nhiều instance cần giữ chỗ ở DB/Redis.
   */
  private async tryReserve(purpose: AiPurpose, estimated: number): Promise<boolean> {
    const used = await this.readUsage(purpose);
    // So sánh và cộng trong CÙNG một đoạn đồng bộ (không có await ở giữa).
    if (used + this.reservedTokens + estimated > this.options.dailyTokenBudget) return false;
    this.reservedTokens += estimated;
    return true;
  }

  /** Còn trần cho mức dùng + mọi chỗ đang giữ (lượt gọi hiện tại đã nằm trong chỗ giữ). */
  private async withinBudget(purpose: AiPurpose): Promise<boolean> {
    const used = await this.readUsage(purpose);
    return used + this.reservedTokens <= this.options.dailyTokenBudget;
  }

  private async readUsage(purpose: AiPurpose): Promise<number> {
    try {
      return await this.options.usage.tokensUsedSince(startOfUtcDay(this.now()));
    } catch {
      // Không đọc được mức dùng thì không biết còn ngân sách: đóng an toàn (fail closed).
      throw this.reject(purpose, new LlmUnavailableError("AI usage store unavailable"));
    }
  }

  private logFailure(
    purpose: AiPurpose,
    failure: AttemptFailure,
    latencyMs: number,
    attempt: number,
  ): void {
    this.options.logger.warn(
      {
        ai_provider: this.options.provider,
        model: this.options.model,
        purpose,
        reason: failure.error.reason,
        failure_kind: failure.kind,
        http_status: "httpStatus" in failure ? failure.httpStatus : undefined,
        attempt,
        latency_ms: latencyMs,
        circuit: this.options.breaker.state,
      },
      "ai provider call failed",
    );
  }

  private reject(purpose: AiPurpose, error: AiDegradedError): AiDegradedError {
    this.options.logger.warn(
      {
        ai_provider: this.options.provider,
        model: this.options.model,
        purpose,
        reason: error.reason,
      },
      "ai provider call rejected",
    );
    return error;
  }

  private async recordSafe(
    purpose: AiPurpose,
    status: UsageStatus,
    inputTokens: number,
    outputTokens: number,
    latencyMs: number,
    tokensEstimated: boolean,
    errorCode?: string,
  ): Promise<void> {
    this.metrics?.observe({
      provider: this.options.provider,
      purpose,
      status,
      reason: errorCode,
      latencyMs,
      inputTokens,
      outputTokens,
    });
    try {
      await this.options.usage.record({
        purpose,
        provider: this.options.provider,
        model: this.options.model,
        status,
        inputTokens,
        outputTokens,
        tokensEstimated,
        latencyMs,
        errorCode,
      });
    } catch {
      // Ghi số đo lỗi không được làm hỏng câu trả lời đã có.
      this.options.logger.warn({ purpose }, "llm_usage record failed");
    }
  }
}
