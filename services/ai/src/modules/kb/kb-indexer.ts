import { ProblemException, type Logger } from "@ticketing/common";
import type { Embedder } from "../embedding/embedder";
import { AiDegradedError } from "../llm/llm.errors";
import { chunkMarkdown, embeddingText } from "./chunker";
import type { ChunkToStore, KbDocumentRow, KbRepository } from "./kb.repository";

export type IndexableDocument = Pick<KbDocumentRow, "id" | "title" | "content" | "version">;

export interface KbIndexResult {
  documents: number;
  chunks: number;
  embedded_chunks: number;
  /** Tài liệu đã đổi version trong lúc index (bản mới hơn tự index), nên bị bỏ qua. */
  stale_documents: number;
  /** Lý do khi embedding lỗi; chunk vẫn được lưu và tìm được bằng tsvector. */
  embedding_error: string | null;
}

export interface KbIndexerOptions {
  /** Số đoạn mỗi lượt gọi embedding (EMBED_MAX_BATCH). */
  batchSize: number;
  /** Khoảng nghỉ tối thiểu giữa hai lượt gọi embedding (KB_EMBED_PAUSE_MS), chống vượt quota. */
  pauseMs: number;
  embeddingEnabled: () => boolean;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/** Lý do ngắn, không chứa nội dung tài liệu (để log/response). */
export function failureReason(error: unknown): string {
  if (error instanceof AiDegradedError) return error.reason;
  if (error instanceof ProblemException) return error.code;
  return "EMBEDDING_ERROR";
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * Chunk theo mục → embed theo lô (có nghỉ giữa các lượt) → thay chunk theo version.
 * Embedder lỗi thì vẫn lưu chunk với embedding NULL: tsvector là cột sinh tự động nên tài liệu vẫn
 * tìm được bằng từ khóa; `POST /v1/admin/kb/reindex` bổ sung vector sau.
 */
export class KbIndexer {
  private nextEmbedAt = 0;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;

  constructor(
    private readonly repo: KbRepository,
    private readonly embedder: Embedder,
    private readonly logger: Logger,
    private readonly options: KbIndexerOptions,
  ) {
    this.sleep = options.sleep ?? defaultSleep;
    this.now = options.now ?? Date.now;
  }

  async index(documents: IndexableDocument[]): Promise<KbIndexResult> {
    const plans = documents.map((doc) => ({ doc, chunks: chunkMarkdown(doc.content) }));
    const texts = plans.flatMap(({ doc, chunks }) =>
      chunks.map((c) => embeddingText(doc.title, c)),
    );
    const { vectors, error } = await this.embedAll(texts);

    let offset = 0;
    let stale = 0;
    let embedded = 0;
    for (const { doc, chunks } of plans) {
      const stored: ChunkToStore[] = chunks.map((chunk, i) => ({
        ...chunk,
        embedding: vectors[offset + i] ?? null,
      }));
      offset += chunks.length;
      const written = await this.repo.replaceChunks(
        doc.id,
        doc.version,
        stored,
        this.embedder.model,
      );
      if (!written) stale += 1;
      else embedded += stored.filter((c) => c.embedding !== null).length;
    }
    return {
      documents: documents.length,
      chunks: texts.length,
      embedded_chunks: embedded,
      stale_documents: stale,
      embedding_error: error,
    };
  }

  private async embedAll(
    texts: string[],
  ): Promise<{ vectors: (number[] | null)[]; error: string | null }> {
    const vectors: (number[] | null)[] = texts.map(() => null);
    if (texts.length === 0) return { vectors, error: null };
    if (!this.options.embeddingEnabled()) return { vectors, error: "AI_DISABLED" };
    for (let i = 0; i < texts.length; i += this.options.batchSize) {
      const wait = this.nextEmbedAt - this.now();
      if (wait > 0) await this.sleep(wait);
      try {
        const batch = await this.embedder.embed(
          texts.slice(i, i + this.options.batchSize),
          "kb-index",
        );
        batch.forEach((vector, j) => {
          vectors[i + j] = vector;
        });
      } catch (error: unknown) {
        const reason = failureReason(error);
        this.logger.warn(
          { job: "kb-index", reason },
          "kb embedding failed; storing chunks for tsvector only",
        );
        return { vectors, error: reason };
      } finally {
        this.nextEmbedAt = this.now() + this.options.pauseMs;
      }
    }
    return { vectors, error: null };
  }
}
