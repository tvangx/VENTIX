import { createHash } from "node:crypto";
import type { GoogleGenAI } from "@google/genai";
import { maskPii, normalizeForMasking } from "../guardrail/pii";
import type { ResilientExecutor } from "../llm/resilient-executor";
import { AiInputTooLongError, ProviderContractError } from "../llm/llm.errors";
import { AiPurpose, estimateTokens } from "../llm/llm.types";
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
  embed(texts: string[], purpose: AiPurpose): Promise<number[][]>;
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
        // Mỗi chuỗi một Content. Với gemini-embedding-2, SDK 2.32.0 gộp `string[]` thành MỘT Content
        // nhiều part (tContents) nên chỉ trả 1 vector; `Content[]` thành một request mỗi phần tử
        // (tContentsForEmbed → requests[]). Xem docs/agent/runs/AI-18.md.
        contents: texts.map((text) => ({ role: "user", parts: [{ text }] })),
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

export class EmbeddingShapeError extends ProviderContractError {}

export interface EmbedderLimits {
  /** Số đoạn tối đa mỗi lượt gọi (EMBED_MAX_BATCH); danh sách dài hơn được tự chia lô. */
  maxBatch: number;
  /**
   * Số ký tự tối đa mỗi đoạn (EMBED_MAX_INPUT_CHARS). Tài liệu Gemini: quá 8.192 token thì
   * bị CẮT ÂM THẦM, nên vượt trần là lỗi 422 thay vì để vector mất nội dung.
   */
  maxInputChars: number;
}

/** Kiểm trần → che PII → chia lô → gọi backend qua ResilientExecutor → kiểm số chiều → chuẩn hóa L2. */
export class ResilientEmbedder implements Embedder {
  constructor(
    private readonly backend: EmbeddingBackend,
    private readonly executor: ResilientExecutor,
    readonly dim: number,
    private readonly limits: EmbedderLimits,
    private readonly onMasked?: (counts: ReturnType<typeof maskPii>["counts"]) => void,
  ) {}

  get model(): string {
    return this.backend.model;
  }

  async embed(texts: string[], purpose: AiPurpose): Promise<number[][]> {
    if (texts.length === 0) return [];
    const max = this.limits.maxInputChars;
    // Kiểm chuỗi gốc (rẻ) rồi văn bản sau chuẩn hóa NFKC (có thể nở chuỗi), TRƯỚC khi thay PII bằng
    // ký hiệu giữ chỗ (dài hơn số gốc, không được làm đoạn hợp lệ sát trần bị 422 oan).
    if (texts.some((t) => t.length > max)) throw new AiInputTooLongError(max);
    const normalized = texts.map(normalizeForMasking);
    if (normalized.some((t) => t.length > max)) throw new AiInputTooLongError(max);
    const results = normalized.map((t) => maskPii(t));
    const masked = results.map((result) => {
      if (Object.values(result.counts).some((n) => n > 0)) this.onMasked?.(result.counts);
      return result.text;
    });
    const vectors: number[][] = [];
    // Tuần tự từng lô: mỗi lô qua ngân sách/breaker/retry riêng, không dồn quota cùng lúc.
    for (let i = 0; i < masked.length; i += this.limits.maxBatch) {
      vectors.push(...(await this.embedBatch(masked.slice(i, i + this.limits.maxBatch), purpose)));
    }
    return vectors;
  }

  private async embedBatch(batch: string[], purpose: AiPurpose): Promise<number[][]> {
    const estimated = batch.reduce((sum, t) => sum + estimateTokens(t), 0);
    let vectors: number[][] = [];
    await this.executor.execute({
      purpose,
      estimatedInputTokens: estimated,
      maxOutputTokens: 0,
      run: async (signal) => {
        const raw = await this.backend.embedBatch(batch, signal);
        // Sai hình dạng được tính là lỗi nhà cung cấp (breaker + AI_DEGRADED), không lưu vector hỏng.
        if (raw.length !== batch.length || raw.some((v) => v.length !== this.dim)) {
          throw new EmbeddingShapeError(
            `expected ${batch.length} vectors of ${this.dim} dims from ${this.backend.model}`,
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
