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
  /** 4xx khác 429: yêu cầu sai, không phải nhà cung cấp lỗi → không tính vào breaker. */
  | { kind: "rejected"; error: AiDegradedError; httpStatus: number };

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
    const { breaker } = this.options;
    const estimated = spec.estimatedInputTokens + spec.maxOutputTokens;

    // Ngân sách kiểm TRƯỚC breaker để lượt bị từ chối vì ngân sách không giữ vé half-open.
    if (!(await this.withinBudget(spec.purpose, estimated))) {
      await this.recordSafe(spec.purpose, "REJECTED", 0, 0, 0, false, "LLM_BUDGET_EXCEEDED");
      throw this.reject(spec.purpose, new LlmBudgetExceededError());
    }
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
      const canRetry =
        failure.kind === "transient" &&
        attempt < this.options.retry.maxRetries &&
        (await this.withinBudget(spec.purpose, estimated));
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
    if (error instanceof ProviderHttpError) {
      const { status } = error;
      if (status === 429) {
        return { kind: "transient", error: new LlmRateLimitedError(), httpStatus: status };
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

  private async withinBudget(purpose: AiPurpose, estimated: number): Promise<boolean> {
    let used: number;
    try {
      used = await this.options.usage.tokensUsedSince(startOfUtcDay(this.now()));
    } catch {
      // Không đọc được mức dùng thì không biết còn ngân sách: đóng an toàn (fail closed).
      throw this.reject(purpose, new LlmUnavailableError("AI usage store unavailable"));
    }
    return used + estimated <= this.options.dailyTokenBudget;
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
