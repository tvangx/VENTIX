import type { Logger } from "@ticketing/common";
import { maskPii, totalMasked } from "../guardrail/pii";
import type { LlmClient, LlmProvider, LlmRequest, LlmResult } from "./llm.types";
import { estimateTokens } from "./llm.types";
import type { ResilientExecutor } from "./resilient-executor";

export interface ResilientLlmClientOptions {
  defaultMaxOutputTokens: number;
  logger: Logger;
  /** Đếm số PII đã che theo loại (metric); không nhận giá trị gốc. */
  onMasked?: (counts: ReturnType<typeof maskPii>["counts"]) => void;
}

/**
 * LlmClient dùng trong service. Che PII ở CHÍNH lớp này (không tin caller đã che), rồi đi qua
 * ResilientExecutor (trần token, circuit breaker, timeout, llm_usage).
 */
export class ResilientLlmClient implements LlmClient {
  constructor(
    private readonly provider: LlmProvider,
    private readonly executor: ResilientExecutor,
    private readonly options: ResilientLlmClientOptions,
  ) {}

  get model(): string {
    return this.provider.model;
  }

  async generate(request: LlmRequest): Promise<LlmResult> {
    const system = maskPii(request.system);
    const prompt = maskPii(request.prompt);
    const masked = {
      email: system.counts.email + prompt.counts.email,
      phone: system.counts.phone + prompt.counts.phone,
      id_number: system.counts.id_number + prompt.counts.id_number,
      name: system.counts.name + prompt.counts.name,
    };
    if (totalMasked(masked) > 0) this.options.onMasked?.(masked);

    const maxOutputTokens = request.maxOutputTokens ?? this.options.defaultMaxOutputTokens;
    const safeRequest: LlmRequest = {
      ...request,
      system: system.text,
      prompt: prompt.text,
      maxOutputTokens: Math.min(maxOutputTokens, this.options.defaultMaxOutputTokens),
    };
    const output = await this.executor.execute({
      purpose: request.purpose,
      estimatedTokens:
        estimateTokens(safeRequest.system) +
        estimateTokens(safeRequest.prompt) +
        (safeRequest.maxOutputTokens ?? 0),
      run: (signal) => this.provider.generate(safeRequest, signal),
    });
    this.options.logger.info(
      {
        ai_provider: this.provider.name,
        model: this.provider.model,
        purpose: request.purpose,
        input_tokens: output.inputTokens,
        output_tokens: output.outputTokens,
        latency_ms: output.latencyMs,
      },
      "llm call ok",
    );
    return {
      text: output.text,
      model: this.provider.model,
      inputTokens: output.inputTokens,
      outputTokens: output.outputTokens,
      latencyMs: output.latencyMs,
    };
  }
}
