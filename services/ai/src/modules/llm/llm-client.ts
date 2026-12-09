import type { Logger } from "@ticketing/common";
import { maskPii, totalMasked } from "../guardrail/pii";
import { AiInputTooLongError } from "./llm.errors";
import type { LlmClient, LlmProvider, LlmRequest, LlmResult } from "./llm.types";
import { estimateTokens } from "./llm.types";
import type { ResilientExecutor } from "./resilient-executor";

export interface ResilientLlmClientOptions {
  defaultMaxOutputTokens: number;
  /** Trần tổng ký tự system + prompt (LLM_MAX_INPUT_CHARS); vượt thì 422, không gọi provider. */
  maxInputChars: number;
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
    // Một prompt rất dài có thể ăn phần lớn ngân sách ngày (review AI-01 #7). Kiểm hai lần:
    // chuỗi gốc (rẻ, trước khi chạy regex), rồi văn bản SAU NFKC + che PII đúng như sẽ gửi đi,
    // vì NFKC có thể nở chuỗi (ví dụ "ﷺ" thành 18 ký tự).
    const max = this.options.maxInputChars;
    if (request.system.length + request.prompt.length > max) throw new AiInputTooLongError(max);
    const system = maskPii(request.system);
    const prompt = maskPii(request.prompt);
    if (system.text.length + prompt.text.length > max) throw new AiInputTooLongError(max);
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
      estimatedInputTokens: estimateTokens(safeRequest.system) + estimateTokens(safeRequest.prompt),
      maxOutputTokens: safeRequest.maxOutputTokens ?? 0,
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
