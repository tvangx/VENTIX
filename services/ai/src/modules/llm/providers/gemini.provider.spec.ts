import { ApiError } from "@google/genai";
import { ProviderHttpError } from "../llm.errors";
import { GeminiLlmProvider, GeminiModels, toProviderError } from "./gemini.provider";

function fakeModels(impl: (params: unknown) => Promise<unknown>) {
  const calls: unknown[] = [];
  const models = {
    generateContent: (params: unknown) => {
      calls.push(params);
      return impl(params);
    },
  } as unknown as GeminiModels;
  return { models, calls };
}

const request = {
  purpose: "eval" as const,
  system: "SYS",
  prompt: "Hỏi gì đó",
  maxOutputTokens: 64,
};

describe("GeminiLlmProvider (fake SDK, no network)", () => {
  it("sends system instruction, token cap and abort signal — and never any tools", async () => {
    const { models, calls } = fakeModels(() =>
      Promise.resolve({
        text: "Trả lời",
        usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 4, thoughtsTokenCount: 2 },
      }),
    );
    const provider = new GeminiLlmProvider(models, "gemini-2.5-flash-lite");
    const signal = new AbortController().signal;
    const out = await provider.generate(request, signal);

    expect(out).toEqual({
      text: "Trả lời",
      inputTokens: 11,
      outputTokens: 6,
      tokensEstimated: false,
    });
    const params = calls[0] as { model: string; contents: string; config: Record<string, unknown> };
    expect(params.model).toBe("gemini-2.5-flash-lite");
    expect(params.contents).toBe("Hỏi gì đó");
    expect(params.config).toMatchObject({
      systemInstruction: "SYS",
      maxOutputTokens: 64,
      abortSignal: signal,
    });
    expect(params.config).not.toHaveProperty("tools");
    expect(params.config).not.toHaveProperty("toolConfig");
  });

  it("estimates tokens and flags it when usage metadata is missing", async () => {
    const { models } = fakeModels(() => Promise.resolve({ text: "abcd" }));
    const out = await new GeminiLlmProvider(models, "m").generate(
      request,
      new AbortController().signal,
    );
    expect(out.tokensEstimated).toBe(true);
    expect(out.outputTokens).toBe(1);
  });

  it("maps ApiError to ProviderHttpError keeping only the status", async () => {
    const { models } = fakeModels(() =>
      Promise.reject(
        new ApiError({ message: "quota exceeded for prompt 'Hỏi gì đó'", status: 429 }),
      ),
    );
    const error = await new GeminiLlmProvider(models, "m")
      .generate(request, new AbortController().signal)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderHttpError);
    expect((error as ProviderHttpError).status).toBe(429);
    expect((error as Error).message).not.toContain("Hỏi gì đó");
  });

  it.each([
    ['API key not valid. Please pass a valid API key. [reason: "API_KEY_INVALID"]', 400, true],
    ['{"status":"FAILED_PRECONDITION"} billing disabled', 400, true],
    ["Invalid JSON payload received for prompt", 400, false],
    ["API_KEY_INVALID", 500, false],
  ])("flags config faults hidden behind 400 (%p, %p → %p)", (message, status, fault) => {
    const error = toProviderError(new ApiError({ message, status }));
    expect(error).toBeInstanceOf(ProviderHttpError);
    expect((error as ProviderHttpError).configFault).toBe(fault);
    expect(error.message).toBe(`provider http ${status}`);
  });
});
