import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { maskPii, normalizeForMasking } from "../guardrail/pii";
import { ProviderContractError } from "../llm/llm.errors";
import type { EmbeddingBackend } from "./embedder";

/**
 * Fixture embedding cho eval trong CI (AI-12): vector THẬT của Gemini, sinh một lần bằng
 * `pnpm eval:fixture`, tra theo sha256 của đúng chuỗi mà backend nhận (đã chuẩn hóa + che PII).
 * CI không gọi API và không cần khóa, nhưng nhánh vector/RRF vẫn mang ngữ nghĩa thật.
 */
const fixtureSchema = z.object({
  model: z.string().min(1),
  dim: z.number().int().positive(),
  generated_at: z.string().min(1),
  /** Văn bản nguồn là KB nội bộ + câu hỏi tổng hợp của bộ eval (không có dữ liệu người dùng). */
  synthetic_questions: z.literal(true),
  /** sha256(hex) của văn bản → vector float32 little-endian, base64. */
  vectors: z.record(z.string().regex(/^[0-9a-f]{64}$/), z.string().min(1)),
});

export type EmbeddingFixtureFile = z.infer<typeof fixtureSchema>;

export class EmbeddingFixtureMissError extends ProviderContractError {}

export const fixtureKey = (backendInput: string): string =>
  createHash("sha256").update(backendInput, "utf8").digest("hex");

/** Chuỗi mà `ResilientEmbedder` thực sự gửi cho backend với văn bản `text` (để sinh khóa fixture). */
export const embeddingBackendInput = (text: string): string =>
  maskPii(normalizeForMasking(text)).text;

export function encodeVector(vector: readonly number[]): string {
  const buf = Buffer.alloc(vector.length * 4);
  vector.forEach((v, i) => buf.writeFloatLE(v, i * 4));
  return buf.toString("base64");
}

function decodeVector(encoded: string, dim: number): number[] {
  const buf = Buffer.from(encoded, "base64");
  if (buf.length !== dim * 4) throw new Error(`fixture vector must have ${dim} float32 values`);
  return Array.from({ length: dim }, (_, i) => buf.readFloatLE(i * 4));
}

export function parseEmbeddingFixture(raw: unknown, dim: number): EmbeddingFixtureFile {
  const fixture = fixtureSchema.parse(raw);
  if (fixture.dim !== dim) throw new Error(`fixture dim ${fixture.dim} != EMBEDDING_DIM ${dim}`);
  return fixture;
}

export function loadEmbeddingFixture(path: string, dim: number): EmbeddingFixtureFile {
  return parseEmbeddingFixture(JSON.parse(readFileSync(path, "utf8")) as unknown, dim);
}

/** Văn bản (chưa che) không có vector trong fixture, theo đúng khóa mà `ResilientEmbedder` sẽ tra. */
export function missingFromFixture(
  fixture: EmbeddingFixtureFile,
  texts: readonly string[],
): string[] {
  return texts.filter(
    (text) => !Object.hasOwn(fixture.vectors, fixtureKey(embeddingBackendInput(text))),
  );
}

/**
 * Backend tra vector đã lưu. Văn bản không có trong fixture → lỗi (breaker/AI_DEGRADED như lỗi nhà
 * cung cấp), để gate CI fail rõ ràng thay vì âm thầm lùi về tsvector. `model` là model đã sinh
 * fixture, nên chunk lưu bằng fixture khớp điều kiện `embedding_model` khi truy vấn.
 */
export class FixtureEmbeddingBackend implements EmbeddingBackend {
  readonly name = "fixture";
  readonly model: string;
  private readonly vectors: Map<string, number[]>;

  constructor(fixture: EmbeddingFixtureFile) {
    this.model = fixture.model;
    this.vectors = new Map(
      Object.entries(fixture.vectors).map(([key, v]) => [key, decodeVector(v, fixture.dim)]),
    );
  }

  embedBatch(texts: string[]): Promise<number[][]> {
    const out: number[][] = [];
    for (const text of texts) {
      const key = fixtureKey(text);
      const vector = this.vectors.get(key);
      // Chỉ in tiền tố khóa băm, không in văn bản.
      if (!vector) {
        return Promise.reject(
          new EmbeddingFixtureMissError(`text ${key.slice(0, 12)} is not in the embedding fixture`),
        );
      }
      out.push(vector);
    }
    return Promise.resolve(out);
  }
}
