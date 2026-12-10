import type { Logger } from "@ticketing/common";
import type { Embedder } from "../embedding/embedder";
import { failureReason } from "./kb-indexer";
import { KbCandidate, KbRepository, lexicalQuery } from "./kb.repository";
import { fuseRrf } from "./rrf";

/** Số ứng viên lấy từ mỗi nhánh trước khi gộp RRF. */
export const KB_CANDIDATES = 20;

/** `hybrid` = tsvector + vector gộp RRF; `lexical` = chỉ tsvector (Embedder lỗi hoặc AI tắt). */
export type RetrievalMode = "hybrid" | "lexical";

export interface RetrievedChunk {
  chunk_id: string;
  document_id: string;
  event_id: string | null;
  ord: number;
  title: string;
  heading: string | null;
  content: string;
  source: string;
  source_url: string | null;
  /** Điểm RRF (hybrid) hoặc ts_rank_cd (lexical); chỉ dùng để so trong cùng một lượt. */
  score: number;
  lexical_rank: number | null;
  vector_rank: number | null;
  /** ts_rank_cd thô của nhánh tsvector; null nếu chunk không có trong nhánh đó. */
  lexical_score: number | null;
  /** Cosine thô (1 − khoảng cách) của nhánh vector; null nếu không có. Dùng cho ngưỡng từ chối (AI-06). */
  vector_score: number | null;
}

export interface RetrievalResult {
  mode: RetrievalMode;
  /** Lý do quay về `lexical` (ví dụ LLM_CIRCUIT_OPEN); null khi hybrid. */
  degraded_reason: string | null;
  chunks: RetrievedChunk[];
}

/** Hai danh sách ứng viên thô; `vector` null khi không embed được câu hỏi. */
export interface CandidateLists {
  lexical: KbCandidate[];
  vector: KbCandidate[] | null;
  degradedReason: string | null;
}

export interface KbRetrieverOptions {
  embeddingEnabled: () => boolean;
  onSearch?: (mode: RetrievalMode) => void;
}

interface BranchHit {
  rank: number | null;
  score: number | null;
}

const MISS: BranchHit = { rank: null, score: null };

function toChunk(
  c: KbCandidate,
  score: number,
  lexical: BranchHit,
  vector: BranchHit,
): RetrievedChunk {
  return {
    chunk_id: c.chunk_id,
    document_id: c.document_id,
    event_id: c.event_id,
    ord: c.ord,
    title: c.title,
    heading: c.heading,
    content: c.content,
    source: c.source,
    source_url: c.source_url,
    score,
    lexical_rank: lexical.rank,
    vector_rank: vector.rank,
    lexical_score: lexical.score,
    vector_score: vector.score,
  };
}

/**
 * Truy xuất lai cho trụ cột RAG (AI-05). Câu hỏi đi qua Embedder (tự che PII trước khi gửi nhà
 * cung cấp) và KHÔNG được ghi log. Embedder lỗi vì bất kỳ lý do gì (timeout, 429, breaker mở, hết
 * ngân sách) thì tự quay về chỉ tsvector, không trả lỗi cho người gọi (ADR-0026 quyết định 6).
 */
export class KbRetriever {
  constructor(
    private readonly repo: KbRepository,
    private readonly embedder: Embedder,
    private readonly logger: Logger,
    private readonly options: KbRetrieverOptions,
  ) {}

  async search(question: string, k: number): Promise<RetrievalResult> {
    const lists = await this.candidates(question);
    const result = KbRetriever.fuse(lists, k);
    this.options.onSearch?.(result.mode);
    return result;
  }

  async candidates(question: string): Promise<CandidateLists> {
    const tsquery = lexicalQuery(question);
    // Hai nhánh chạy song song; lỗi DB ở nhánh nào cũng ném ra (không phải lỗi AI để giáng cấp).
    const [lexical, vectorSide] = await Promise.all([
      tsquery ? this.repo.searchLexical(tsquery, KB_CANDIDATES) : Promise.resolve([]),
      this.vectorCandidates(question),
    ]);
    return { lexical, ...vectorSide };
  }

  private async vectorCandidates(
    question: string,
  ): Promise<{ vector: KbCandidate[] | null; degradedReason: string | null }> {
    if (!this.options.embeddingEnabled()) return { vector: null, degradedReason: "AI_DISABLED" };
    let queryVector: number[] | undefined;
    try {
      [queryVector] = await this.embedder.embed([question], "query-embed");
    } catch (error: unknown) {
      const reason = failureReason(error);
      this.logger.warn(
        { component: "kb-retriever", reason },
        "query embedding failed; tsvector only",
      );
      return { vector: null, degradedReason: reason };
    }
    if (!queryVector) return { vector: null, degradedReason: "EMBEDDING_ERROR" };
    const vector = await this.repo.searchVector(queryVector, this.embedder.model, KB_CANDIDATES);
    return { vector, degradedReason: null };
  }

  /** Gộp hai danh sách bằng RRF; không có danh sách vector thì trả nguyên thứ tự tsvector. */
  static fuse(lists: CandidateLists, k: number): RetrievalResult {
    if (lists.vector === null) {
      return {
        mode: "lexical",
        degraded_reason: lists.degradedReason,
        chunks: lists.lexical
          .slice(0, k)
          .map((c, i) => toChunk(c, c.score, { rank: i + 1, score: c.score }, MISS)),
      };
    }
    const byId = new Map<string, KbCandidate>();
    for (const c of [...lists.lexical, ...lists.vector])
      if (!byId.has(c.chunk_id)) byId.set(c.chunk_id, c);
    const lexicalScore = new Map(lists.lexical.map((c) => [c.chunk_id, c.score]));
    const vectorScore = new Map(lists.vector.map((c) => [c.chunk_id, c.score]));
    const fused = fuseRrf([
      lists.lexical.map((c) => c.chunk_id),
      lists.vector.map((c) => c.chunk_id),
    ]);
    const chunks: RetrievedChunk[] = [];
    for (const item of fused.slice(0, k)) {
      const candidate = byId.get(item.id);
      if (!candidate) continue;
      chunks.push(
        toChunk(
          candidate,
          item.score,
          { rank: item.ranks[0] ?? null, score: lexicalScore.get(item.id) ?? null },
          { rank: item.ranks[1] ?? null, score: vectorScore.get(item.id) ?? null },
        ),
      );
    }
    return { mode: "hybrid", degraded_reason: null, chunks };
  }
}
