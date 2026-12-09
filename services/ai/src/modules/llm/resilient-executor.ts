import type { Logger } from "@ticketing/common";
import { CircuitBreaker } from "./circuit-breaker";
import {
  AiDegradedError,
  LlmBudgetExceededError,
  LlmCircuitOpenError,
  LlmRateLimitedError,
  LlmTimeoutError,
  LlmUnavailableError,
  ProviderHttpError,
} from "./llm.errors";
import type { ProviderOutput } from "./llm.types";
import { startOfUtcDay, UsageStatus, UsageStore } from "./usage-store";

export interface ExecutorOptions {
  provider: string;
  model: string;
  timeoutMs: number;
  dailyTokenBudget: number;
  breaker: CircuitBreaker;
  usage: UsageStore;
  logger: Logger;
  now?: () => number;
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
  purpose: string;
  /** Ước lượng token (vào + ra tối đa) để chặn trước khi vượt trần. */
  estimatedTokens: number;
  run(signal: AbortSignal): Promise<ProviderOutput>;
}

class TimeoutSignal extends Error {}

/**
 * Bọc mọi lượt gọi nhà cung cấp AI: trần token/ngày → circuit breaker → timeout → ghi llm_usage.
 * Không bao giờ log prompt hay nội dung trả về; chỉ log nhãn, model, token, độ trễ, mã lỗi.
 */
export class ResilientExecutor {
  private readonly now: () => number;

  constructor(
    private readonly options: ExecutorOptions,
    private readonly metrics?: ExecutionMetricsSink,
  ) {
    this.now = options.now ?? Date.now;
  }

  get circuitState(): CircuitBreaker["state"] {
    return this.options.breaker.state;
  }

  async execute(spec: ExecuteSpec): Promise<ProviderOutput & { latencyMs: number }> {
    const { breaker, usage } = this.options;

    // Ngân sách kiểm TRƯỚC breaker để lượt bị từ chối vì ngân sách không giữ vé half-open.
    let used: number;
    try {
      used = await usage.tokensUsedSince(startOfUtcDay(this.now()));
    } catch {
      // Không đọc được mức dùng thì không biết còn ngân sách: đóng an toàn (fail closed).
      throw this.reject(spec.purpose, new LlmUnavailableError("AI usage store unavailable"));
    }
    if (used + spec.estimatedTokens > this.options.dailyTokenBudget) {
      await this.recordSafe(spec.purpose, "REJECTED", 0, 0, 0, false, "LLM_BUDGET_EXCEEDED");
      throw this.reject(spec.purpose, new LlmBudgetExceededError());
    }
    if (!breaker.tryAcquire()) {
      await this.recordSafe(spec.purpose, "REJECTED", 0, 0, 0, false, "LLM_CIRCUIT_OPEN");
      throw this.reject(spec.purpose, new LlmCircuitOpenError());
    }

    const started = this.now();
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
      const latencyMs = this.now() - started;
      breaker.onSuccess();
      await this.recordSafe(
        spec.purpose,
        "OK",
        output.inputTokens,
        output.outputTokens,
        latencyMs,
        output.tokensEstimated,
      );
      return { ...output, latencyMs };
    } catch (error: unknown) {
      const latencyMs = this.now() - started;
      breaker.onFailure();
      const mapped = this.mapError(error);
      const status: UsageStatus = mapped.reason === "LLM_TIMEOUT" ? "TIMEOUT" : "ERROR";
      await this.recordSafe(spec.purpose, status, 0, 0, latencyMs, false, mapped.reason);
      this.options.logger.warn(
        {
          ai_provider: this.options.provider,
          model: this.options.model,
          purpose: spec.purpose,
          reason: mapped.reason,
          http_status: error instanceof ProviderHttpError ? error.status : undefined,
          latency_ms: latencyMs,
          circuit: breaker.state,
        },
        "ai provider call failed",
      );
      throw mapped;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private mapError(error: unknown): AiDegradedError {
    if (error instanceof TimeoutSignal) return new LlmTimeoutError(this.options.timeoutMs);
    if (error instanceof ProviderHttpError && error.status === 429)
      return new LlmRateLimitedError();
    return new LlmUnavailableError();
  }

  private reject(purpose: string, error: AiDegradedError): AiDegradedError {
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
    purpose: string,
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
