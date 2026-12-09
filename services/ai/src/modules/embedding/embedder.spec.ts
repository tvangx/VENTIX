import { createLogger } from "@ticketing/common";
import { CircuitBreaker } from "../llm/circuit-breaker";
import { LlmUnavailableError, ProviderHttpError } from "../llm/llm.errors";
import { ResilientExecutor } from "../llm/resilient-executor";
import { InMemoryUsageStore } from "../llm/usage-store";
import {
  EmbeddingBackend,
  GeminiEmbedModels,
  GeminiEmbeddingBackend,
  l2Normalize,
  MockEmbeddingBackend,
  ResilientEmbedder,
} from "./embedder";

const DIM = 768;

function embedderWith(backend: EmbeddingBackend) {
  const usage = new InMemoryUsageStore();
  const executor = new ResilientExecutor({
    provider: backend.name,
    model: backend.model,
    timeoutMs: 200,
    dailyTokenBudget: 100_000,
    breaker: new CircuitBreaker({ failureThreshold: 3, cooldownMs: 1000 }),
    usage,
    logger: createLogger("ai-test", { level: "silent" }),
  });
  return { embedder: new ResilientEmbedder(backend, executor, DIM), usage };
}

const norm = (v: number[]) => Math.sqrt(v.reduce((s, x) => s + x * x, 0));

describe("ResilientEmbedder with MockEmbeddingBackend", () => {
  it("returns one unit-length 768-d vector per text", async () => {
    const { embedder } = embedderWith(new MockEmbeddingBackend(DIM));
    const vectors = await embedder.embed(["vé concert", "hoàn tiền"], "test");
    expect(vectors).toHaveLength(2);
    for (const v of vectors) {
      expect(v).toHaveLength(DIM);
      expect(norm(v)).toBeCloseTo(1, 6);
    }
  });

  it("is deterministic per text and differs across texts", async () => {
    const { embedder } = embedderWith(new MockEmbeddingBackend(DIM));
    const [a1, b] = await embedder.embed(["giữ ghế", "thanh toán"], "test");
    const [a2] = await embedder.embed(["giữ ghế"], "test");
    expect(a2).toEqual(a1);
    expect(b).not.toEqual(a1);
  });

  it("masks PII before the backend sees the text", async () => {
    const backend = new MockEmbeddingBackend(DIM);
    const { embedder } = embedderWith(backend);
    await embedder.embed(["liên hệ bob@example.com hoặc 0987654321"], "test");
    expect(backend.calls[0]).toEqual(["liên hệ [EMAIL] hoặc [PHONE]"]);
  });

  it("records estimated token usage", async () => {
    const { embedder, usage } = embedderWith(new MockEmbeddingBackend(DIM));
    await embedder.embed(["abcdefgh"], "kb-index");
    expect(usage.records).toEqual([
      expect.objectContaining({
        purpose: "kb-index",
        status: "OK",
        tokensEstimated: true,
        inputTokens: 2,
      }),
    ]);
  });

  it("returns [] for no input without calling the backend", async () => {
    const backend = new MockEmbeddingBackend(DIM);
    const { embedder } = embedderWith(backend);
    await expect(embedder.embed([], "test")).resolves.toEqual([]);
    expect(backend.calls).toHaveLength(0);
  });

  it("treats a wrong-dimension response as a provider failure (AI_DEGRADED), not data", async () => {
    const wrong: EmbeddingBackend = {
      name: "fake",
      model: "fake",
      embedBatch: (texts) => Promise.resolve(texts.map(() => [1, 0, 0])),
    };
    const { embedder, usage } = embedderWith(wrong);
    await expect(embedder.embed(["x"], "test")).rejects.toBeInstanceOf(LlmUnavailableError);
    expect(usage.records.at(-1)).toMatchObject({ status: "ERROR" });
  });
});

describe("GeminiEmbeddingBackend (fake SDK, no network)", () => {
  it("requests outputDimensionality=768 with the abort signal and returns values", async () => {
    const calls: unknown[] = [];
    const models = {
      embedContent: (params: unknown) => {
        calls.push(params);
        return Promise.resolve({ embeddings: [{ values: [0.6, 0.8] }] });
      },
    } as unknown as GeminiEmbedModels;
    const backend = new GeminiEmbeddingBackend(models, "gemini-embedding-2", DIM);
    const signal = new AbortController().signal;
    await expect(backend.embedBatch(["a"], signal)).resolves.toEqual([[0.6, 0.8]]);
    expect(calls[0]).toEqual({
      model: "gemini-embedding-2",
      contents: ["a"],
      config: { outputDimensionality: DIM, abortSignal: signal },
    });
  });

  it("hides SDK error messages behind ProviderHttpError", async () => {
    const models = {
      embedContent: () => Promise.reject(new Error("raw SDK message with user text")),
    } as unknown as GeminiEmbedModels;
    const backend = new GeminiEmbeddingBackend(models, "gemini-embedding-2", DIM);
    const error = await backend
      .embedBatch(["a"], new AbortController().signal)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderHttpError);
    expect((error as Error).message).not.toContain("user text");
  });
});

describe("l2Normalize", () => {
  it("normalizes and rejects a zero vector", () => {
    expect(l2Normalize([3, 4])).toEqual([0.6, 0.8]);
    expect(() => l2Normalize([0, 0])).toThrow();
  });
});
