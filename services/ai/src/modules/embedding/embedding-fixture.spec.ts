import { createLogger } from "@ticketing/common";
import { CircuitBreaker } from "../llm/circuit-breaker";
import { ResilientExecutor } from "../llm/resilient-executor";
import { InMemoryUsageStore } from "../llm/usage-store";
import { ResilientEmbedder } from "./embedder";
import {
  embeddingBackendInput,
  encodeVector,
  fixtureKey,
  FixtureEmbeddingBackend,
  missingFromFixture,
  parseEmbeddingFixture,
} from "./embedding-fixture";

const DIM = 4;

function fixtureFor(texts: Record<string, number[]>) {
  return parseEmbeddingFixture(
    {
      model: "gemini-embedding-2",
      dim: DIM,
      generated_at: "2026-12-11T00:00:00Z",
      synthetic_questions: true,
      vectors: Object.fromEntries(
        Object.entries(texts).map(([text, v]) => [
          fixtureKey(embeddingBackendInput(text)),
          encodeVector(v),
        ]),
      ),
    },
    DIM,
  );
}

function embedderFor(texts: Record<string, number[]>): ResilientEmbedder {
  const backend = new FixtureEmbeddingBackend(fixtureFor(texts));
  const executor = new ResilientExecutor({
    provider: backend.name,
    model: backend.model,
    timeoutMs: 200,
    dailyTokenBudget: 100_000,
    breaker: new CircuitBreaker({ failureThreshold: 3, cooldownMs: 1000 }),
    usage: new InMemoryUsageStore(),
    logger: createLogger("ai-test", { level: "silent" }),
    retry: { maxRetries: 0, baseDelayMs: 1, maxDelayMs: 1 },
  });
  return new ResilientEmbedder(backend, executor, DIM, { maxBatch: 10, maxInputChars: 1000 });
}

describe("FixtureEmbeddingBackend (AI-12)", () => {
  it("returns the stored vector for the exact text the embedder sends, keeping the model name", async () => {
    const embedder = embedderFor({ "Giữ ghế được bao lâu?": [3, 0, 4, 0] });
    expect(embedder.model).toBe("gemini-embedding-2");
    const [vector] = await embedder.embed(["Giữ ghế được bao lâu?"], "query-embed");
    expect(vector?.map((x) => Number(x.toFixed(6)))).toEqual([0.6, 0, 0.8, 0]);
  });

  it("fails loudly when a text is missing instead of inventing a vector", async () => {
    const embedder = embedderFor({ "câu có sẵn": [1, 0, 0, 0] });
    await expect(embedder.embed(["câu chưa có trong fixture"], "query-embed")).rejects.toThrow();
    // eval:ci dùng cùng khóa để kiểm phủ trước khi chạy.
    expect(
      missingFromFixture(fixtureFor({ "câu có sẵn": [1, 0, 0, 0] }), ["câu có sẵn", "câu mới"]),
    ).toEqual(["câu mới"]);
  });
});
