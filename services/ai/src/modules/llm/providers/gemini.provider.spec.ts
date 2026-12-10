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
    const provider = new GeminiLlmProvider(models, "gemini-3.5-flash-lite");
    const signal = new AbortController().signal;
    const out = await provider.generate(request, signal);

    expect(out).toEqual({
      text: "Trả lời",
      inputTokens: 11,
      outputTokens: 6,
      tokensEstimated: false,
    });
    const params = calls[0] as { model: string; contents: string; config: Record<string, unknown> };
    expect(params.model).toBe("gemini-3.5-flash-lite");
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

  // SDK @google/genai đặt message = JSON.stringify(body lỗi) của Google API; các body dưới đây theo
  // định dạng lỗi chuẩn (error.code/message/status/details[].reason), không chứa nội dung thật.
  const body = (status: string, message: string, reason?: string): string =>
    JSON.stringify({
      error: {
        code: 400,
        message,
        status,
        ...(reason
          ? {
              details: [
                {
                  "@type": "type.googleapis.com/google.rpc.ErrorInfo",
                  reason,
                  domain: "googleapis.com",
                },
              ],
            }
          : {}),
      },
    });

  it.each([
    [
      body(
        "INVALID_ARGUMENT",
        "API key not valid. Please pass a valid API key.",
        "API_KEY_INVALID",
      ),
      400,
      true,
    ],
    [body("FAILED_PRECONDITION", "User location is not supported for the API use."), 400, true],
    [body("INVALID_ARGUMENT", 'Invalid JSON payload received. Unknown name "foo".'), 400, false],
    [body("INVALID_ARGUMENT", "Request contains an invalid argument."), 400, false],
    [body("INTERNAL", "An internal error has occurred.", "API_KEY_INVALID"), 500, false],
  ])("flags config faults hidden behind 400 (%p, %p → %p)", (message, status, fault) => {
    const error = toProviderError(new ApiError({ message, status }));
    expect(error).toBeInstanceOf(ProviderHttpError);
    expect((error as ProviderHttpError).configFault).toBe(fault);
    expect(error.message).toBe(`provider http ${status}`);
  });
});
