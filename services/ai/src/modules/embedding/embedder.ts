import { createHash } from "node:crypto";
import type { GoogleGenAI } from "@google/genai";
import { maskPii } from "../guardrail/pii";
import type { ResilientExecutor } from "../llm/resilient-executor";
import { estimateTokens } from "../llm/llm.types";
import { toProviderError } from "../llm/providers/gemini.provider";

/** Một backend embedding thô (không che PII, không timeout); dùng qua ResilientEmbedder. */
export interface EmbeddingBackend {
  readonly name: string;
  readonly model: string;
  embedBatch(texts: string[], signal: AbortSignal): Promise<number[][]>;
}

/** Điểm vào duy nhất cho code nghiệp vụ (AI-02, AI-05). */
export interface Embedder {
  readonly model: string;
  readonly dim: number;
  embed(texts: string[], purpose: string): Promise<number[][]>;
}

export function l2Normalize(vector: number[]): number[] {
  const norm = Math.sqrt(vector.reduce((sum, v) => sum + v * v, 0));
  if (!Number.isFinite(norm) || norm === 0) throw new Error("cannot normalize a zero vector");
  return vector.map((v) => v / norm);
}

export type GeminiEmbedModels = Pick<GoogleGenAI["models"], "embedContent">;

/**
 * gemini-embedding-2, 768 chiều (ADR-0026 quyết định 6). Theo tài liệu, model tự chuẩn hóa ở 768;
 * vẫn chuẩn hóa lại để cosine/inner product nhất quán nếu đổi model sau này.
 */
export class GeminiEmbeddingBackend implements EmbeddingBackend {
  readonly name = "gemini";

  constructor(
    private readonly models: GeminiEmbedModels,
    readonly model: string,
    private readonly dim: number,
  ) {}

  async embedBatch(texts: string[], signal: AbortSignal): Promise<number[][]> {
    try {
      const response = await this.models.embedContent({
        model: this.model,
        contents: texts,
        config: { outputDimensionality: this.dim, abortSignal: signal },
      });
      return (response.embeddings ?? []).map((e) => e.values ?? []);
    } catch (error: unknown) {
      throw toProviderError(error);
    }
  }
}

/**
 * Embedding giả, xác định theo nội dung (SHA-256 → PRNG xorshift32). Dùng cho test/CI:
 * cùng văn bản luôn ra cùng vector; KHÔNG mang ngữ nghĩa, không dùng để đo chất lượng.
 */
export class MockEmbeddingBackend implements EmbeddingBackend {
  readonly name = "mock";
  readonly model = "mock-embedding";
  readonly calls: string[][] = [];

  constructor(private readonly dim: number) {}

  embedBatch(texts: string[]): Promise<number[][]> {
    this.calls.push(texts);
    return Promise.resolve(texts.map((text) => this.vectorFor(text)));
  }

  private vectorFor(text: string): number[] {
    let state = createHash("sha256").update(text, "utf8").digest().readUInt32BE(0) || 1;
    const out: number[] = [];
    for (let i = 0; i < this.dim; i += 1) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      state >>>= 0;
      out.push(state / 0xffffffff - 0.5);
    }
    return out;
  }
}

export class EmbeddingShapeError extends Error {}

/** Che PII → gọi backend qua ResilientExecutor → kiểm số chiều → chuẩn hóa L2. */
export class ResilientEmbedder implements Embedder {
  constructor(
    private readonly backend: EmbeddingBackend,
    private readonly executor: ResilientExecutor,
    readonly dim: number,
    private readonly onMasked?: (counts: ReturnType<typeof maskPii>["counts"]) => void,
  ) {}

  get model(): string {
    return this.backend.model;
  }

  async embed(texts: string[], purpose: string): Promise<number[][]> {
    if (texts.length === 0) return [];
    const masked = texts.map((t) => {
      const result = maskPii(t);
      if (Object.values(result.counts).some((n) => n > 0)) this.onMasked?.(result.counts);
      return result.text;
    });
    const estimated = masked.reduce((sum, t) => sum + estimateTokens(t), 0);
    let vectors: number[][] = [];
    await this.executor.execute({
      purpose,
      estimatedTokens: estimated,
      run: async (signal) => {
        const raw = await this.backend.embedBatch(masked, signal);
        // Sai hình dạng được tính là lỗi nhà cung cấp (breaker + AI_DEGRADED), không lưu vector hỏng.
        if (raw.length !== masked.length || raw.some((v) => v.length !== this.dim)) {
          throw new EmbeddingShapeError(
            `expected ${masked.length} vectors of ${this.dim} dims from ${this.backend.model}`,
          );
        }
        vectors = raw.map(l2Normalize);
        // API embedding không trả usage: ghi số ước lượng và gắn cờ tokens_estimated.
        return { text: "", inputTokens: estimated, outputTokens: 0, tokensEstimated: true };
      },
    });
    return vectors;
  }
}
