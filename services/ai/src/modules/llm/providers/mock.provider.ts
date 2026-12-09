import { ProviderHttpError } from "../llm.errors";
import type { LlmProvider, LlmRequest, ProviderOutput } from "../llm.types";
import { estimateTokens } from "../llm.types";

export type MockBehavior =
  | { kind: "reply"; text?: (request: LlmRequest) => string; delayMs?: number }
  | { kind: "http_error"; status: number }
  /** Không bao giờ trả lời cho tới khi bị abort (giả lập nhà cung cấp treo). */
  | { kind: "hang" };

/**
 * LLM giả cho test, CI và load test (AI_PLAN §10): không gọi mạng, kết quả xác định.
 * Mặc định trả lời cố định có tiền tố [mock] để không bị nhầm với câu trả lời thật.
 */
export class MockLlmProvider implements LlmProvider {
  readonly name = "mock";
  readonly model = "mock-llm";
  readonly calls: LlmRequest[] = [];
  private behavior: MockBehavior;
  /** Hành vi dùng MỘT lần cho các lượt gọi kế tiếp (test retry), trước hành vi mặc định. */
  private readonly queue: MockBehavior[] = [];

  constructor(behavior: MockBehavior = { kind: "reply" }) {
    this.behavior = behavior;
  }

  setBehavior(behavior: MockBehavior): void {
    this.behavior = behavior;
  }

  enqueue(...behaviors: MockBehavior[]): void {
    this.queue.push(...behaviors);
  }

  async generate(request: LlmRequest, signal: AbortSignal): Promise<ProviderOutput> {
    this.calls.push(request);
    const behavior = this.queue.shift() ?? this.behavior;
    if (behavior.kind === "http_error") throw new ProviderHttpError(behavior.status);
    if (behavior.kind === "hang") {
      await new Promise<never>((_, reject) => {
        signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      });
    }
    const delayMs = behavior.kind === "reply" ? (behavior.delayMs ?? 0) : 0;
    if (delayMs > 0) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, delayMs);
        signal.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            reject(new Error("aborted"));
          },
          { once: true },
        );
      });
    }
    const text =
      behavior.kind === "reply" && behavior.text
        ? behavior.text(request)
        : `[mock] ${request.purpose}`;
    return {
      text,
      inputTokens: estimateTokens(request.system) + estimateTokens(request.prompt),
      outputTokens: estimateTokens(text),
      tokensEstimated: true,
    };
  }
}
