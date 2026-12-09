import { ApiError, GoogleGenAI } from "@google/genai";
import { ProviderHttpError } from "../llm.errors";
import type { LlmProvider, LlmRequest, ProviderOutput } from "../llm.types";
import { estimateTokens } from "../llm.types";

/** Phần nhỏ của SDK mà adapter dùng; tách ra để test không cần mạng hay khóa. */
export type GeminiModels = Pick<GoogleGenAI["models"], "generateContent">;

/**
 * Chuyển mọi lỗi của SDK thành ProviderHttpError (chỉ giữ mã HTTP). Thông điệp gốc của SDK có thể
 * chứa một phần yêu cầu, nên không được đi vào log hay response.
 */
export function toProviderError(error: unknown): Error {
  if (error instanceof ApiError) {
    // Gemini trả 400 cho cả lỗi khóa/dự án (API_KEY_INVALID, FAILED_PRECONDITION: billing, vùng):
    // đây là lỗi cấu hình phía nhà cung cấp, không phải yêu cầu sai. Chỉ đọc mã, không giữ thông điệp.
    const configFault =
      error.status === 400 &&
      /API_KEY_INVALID|API key not valid|FAILED_PRECONDITION/i.test(error.message);
    return new ProviderHttpError(error.status, configFault);
  }
  if (error instanceof Error && error.name === "AbortError") return new Error("aborted");
  return new ProviderHttpError(0);
}

/**
 * Adapter Gemini API (bậc miễn phí, ADR-0026 quyết định 5). Tài liệu: ai.google.dev/gemini-api.
 * Không truyền `tools` (LLM không được gọi công cụ); `abortSignal` chỉ hủy phía client.
 */
export class GeminiLlmProvider implements LlmProvider {
  readonly name = "gemini";

  constructor(
    private readonly models: GeminiModels,
    readonly model: string,
  ) {}

  async generate(request: LlmRequest, signal: AbortSignal): Promise<ProviderOutput> {
    try {
      const response = await this.models.generateContent({
        model: this.model,
        contents: request.prompt,
        config: {
          systemInstruction: request.system,
          maxOutputTokens: request.maxOutputTokens,
          temperature: request.temperature ?? 0.2,
          abortSignal: signal,
        },
      });
      const text = response.text ?? "";
      const usage = response.usageMetadata;
      const hasUsage =
        usage?.promptTokenCount !== undefined && usage.candidatesTokenCount !== undefined;
      return {
        text,
        inputTokens:
          usage?.promptTokenCount ??
          estimateTokens(request.system) + estimateTokens(request.prompt),
        // Token "suy nghĩ" cũng bị tính vào quota, nên cộng vào đầu ra.
        outputTokens:
          (usage?.candidatesTokenCount ?? estimateTokens(text)) + (usage?.thoughtsTokenCount ?? 0),
        tokensEstimated: !hasUsage,
      };
    } catch (error: unknown) {
      throw toProviderError(error);
    }
  }
}
