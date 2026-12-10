import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { toVectorLiteral } from "../recommend/recommend.repository";
import type { ChunkDraft } from "./chunker";

export interface KbDocumentRow {
  id: string;
  event_id: string | null;
  title: string;
  source: string;
  source_url: string | null;
  content: string;
  trusted: boolean;
  status: "ACTIVE" | "ARCHIVED";
  version: number;
  created_at: Date;
  updated_at: Date;
  chunk_count: number;
  embedded_chunk_count: number;
}

export interface KbDocumentInput {
  id: string;
  eventId: string | null;
  title: string;
  source: string;
  sourceUrl: string | null;
  content: string;
  trusted: boolean;
}

export interface ChunkToStore extends ChunkDraft {
  embedding: number[] | null;
}

/** Một hàng ứng viên từ một nhánh truy xuất (từ khóa hoặc vector). */
export interface KbCandidate {
  chunk_id: string;
  document_id: string;
  /** Sự kiện của tài liệu (null = FAQ chung); ref:event_db. Dùng để trả link sự kiện ở chat. */
  event_id: string | null;
  ord: number;
  title: string;
  heading: string | null;
  content: string;
  source: string;
  source_url: string | null;
  /** ts_rank_cd (từ khóa) hoặc 1 − khoảng cách cosine (vector). */
  score: number;
}

const DOC_COLUMNS = `
  d.id, d.event_id, d.title, d.source, d.source_url, d.content, d.trusted, d.status, d.version,
  d.created_at, d.updated_at,
  (SELECT count(*)::int FROM faq_chunks c WHERE c.document_id = d.id) AS chunk_count,
  (SELECT count(*)::int FROM faq_chunks c WHERE c.document_id = d.id AND c.embedding IS NOT NULL)
    AS embedded_chunk_count`;

const CANDIDATE_COLUMNS = `
  c.id AS chunk_id, c.document_id, d.event_id, c.ord, d.title, c.heading, c.content, d.source,
  d.source_url`;

/**
 * Chỉ tài liệu nội bộ đáng tin và còn hiệu lực mới được truy xuất (ADR-0026 quyết định 7):
 * nội dung admin chưa duyệt (`trusted = false`) không bao giờ vào ngữ cảnh LLM.
 */
const SEARCHABLE = `d.status = 'ACTIVE' AND d.trusted`;

/** Số từ khóa tối đa của một câu hỏi đưa vào tsquery (chặn truy vấn phình). */
const MAX_TERMS = 32;

/**
 * Tách câu hỏi thành từ khóa cho `to_tsquery('simple', …)` nối bằng OR. Chỉ giữ chữ và số
 * (Unicode), nên không ký tự điều khiển tsquery nào (`&|!():*'\`) lọt vào. NFC + chữ thường để khớp
 * với tsvector cấu hình `simple`. Dùng OR (không AND như plainto_tsquery) vì câu hỏi tự nhiên dài
 * hiếm khi chứa đủ mọi từ của một mục; ts_rank_cd vẫn ưu tiên mục khớp nhiều từ.
 */
export function lexicalQuery(question: string): string | null {
  const terms = new Set(
    question
      .normalize("NFC")
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((term) => term.length > 0),
  );
  if (terms.size === 0) return null;
  return [...terms].slice(0, MAX_TERMS).join(" | ");
}

export class KbRepository {
  constructor(private readonly pool: Pool) {}

  async listDocuments(afterId: string | null, limit: number): Promise<KbDocumentRow[]> {
    const { rows } = await this.pool.query<KbDocumentRow>(
      `SELECT ${DOC_COLUMNS} FROM faq_documents d
       WHERE ($1::uuid IS NULL OR d.id > $1::uuid)
       ORDER BY d.id LIMIT $2`,
      [afterId, limit],
    );
    return rows;
  }

  async getDocument(id: string): Promise<KbDocumentRow | null> {
    const { rows } = await this.pool.query<KbDocumentRow>(
      `SELECT ${DOC_COLUMNS} FROM faq_documents d WHERE d.id = $1`,
      [id],
    );
    return rows[0] ?? null;
  }

  async activeDocuments(id?: string): Promise<KbDocumentRow[]> {
    const { rows } = await this.pool.query<KbDocumentRow>(
      `SELECT ${DOC_COLUMNS} FROM faq_documents d
       WHERE d.status = 'ACTIVE' AND ($1::uuid IS NULL OR d.id = $1::uuid)
       ORDER BY d.id`,
      [id ?? null],
    );
    return rows;
  }

  /**
   * Tạo hoặc thay tài liệu. Chỉ tăng `version` khi nội dung thật sự đổi (hoặc đang ARCHIVED), nên
   * gửi lại cùng PUT là no-op và không phải index lại (idempotent). Trả `changed = true` khi cần index.
   */
  async upsertDocument(input: KbDocumentInput): Promise<{ changed: boolean; created: boolean }> {
    const { rows } = await this.pool.query<{ created: boolean }>(
      `INSERT INTO faq_documents (id, event_id, title, source, source_url, content, trusted)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (id) DO UPDATE SET
         event_id = EXCLUDED.event_id, title = EXCLUDED.title, source = EXCLUDED.source,
         source_url = EXCLUDED.source_url, content = EXCLUDED.content, trusted = EXCLUDED.trusted,
         status = 'ACTIVE', version = faq_documents.version + 1, updated_at = now()
       WHERE (faq_documents.event_id, faq_documents.title, faq_documents.source,
              faq_documents.source_url, faq_documents.content, faq_documents.trusted,
              faq_documents.status)
         IS DISTINCT FROM
             (EXCLUDED.event_id, EXCLUDED.title, EXCLUDED.source, EXCLUDED.source_url,
              EXCLUDED.content, EXCLUDED.trusted, 'ACTIVE')
       RETURNING (xmax = 0) AS created`,
      [
        input.id,
        input.eventId,
        input.title,
        input.source,
        input.sourceUrl,
        input.content,
        input.trusted,
      ],
    );
    const row = rows[0];
    return { changed: row !== undefined, created: row?.created ?? false };
  }

  /** Lưu trữ tài liệu và xóa chunk trong cùng transaction; gọi lại khi đã ARCHIVED là no-op. */
  async archiveDocument(id: string): Promise<boolean> {
    return this.inTransaction(async (client) => {
      const { rows } = await client.query<{ status: string }>(
        `SELECT status FROM faq_documents WHERE id = $1 FOR UPDATE`,
        [id],
      );
      if (!rows[0]) return false;
      if (rows[0].status === "ACTIVE") {
        await client.query(
          `UPDATE faq_documents SET status = 'ARCHIVED', version = version + 1, updated_at = now()
           WHERE id = $1 AND status = 'ACTIVE'`,
          [id],
        );
      }
      await client.query(`DELETE FROM faq_chunks WHERE document_id = $1`, [id]);
      return true;
    });
  }

  /**
   * Thay toàn bộ chunk của tài liệu nếu tài liệu vẫn ở đúng `version` đã đọc lúc chunk/embed.
   * Khóa hàng tài liệu nên PUT và reindex chạy song song không ghi đè lẫn nhau: bản cũ hơn bị bỏ
   * (trả false), bản mới hơn tự index nội dung của nó.
   */
  async replaceChunks(
    documentId: string,
    expectedVersion: number,
    chunks: ChunkToStore[],
    embeddingModel: string,
  ): Promise<boolean> {
    return this.inTransaction(async (client) => {
      const { rows } = await client.query<{ version: number; status: string }>(
        `SELECT version, status FROM faq_documents WHERE id = $1 FOR UPDATE`,
        [documentId],
      );
      const doc = rows[0];
      if (!doc || doc.status !== "ACTIVE" || doc.version !== expectedVersion) return false;
      await client.query(`DELETE FROM faq_chunks WHERE document_id = $1`, [documentId]);
      for (const chunk of chunks) {
        await client.query(
          `INSERT INTO faq_chunks (id, document_id, ord, heading, content, embedding, embedding_model)
           VALUES ($1, $2, $3, $4, $5, $6::vector, $7)`,
          [
            randomUUID(),
            documentId,
            chunk.ord,
            chunk.heading,
            chunk.content,
            chunk.embedding ? toVectorLiteral(chunk.embedding) : null,
            chunk.embedding ? embeddingModel : null,
          ],
        );
      }
      return true;
    });
  }

  async searchLexical(tsquery: string, limit: number): Promise<KbCandidate[]> {
    const { rows } = await this.pool.query<KbCandidate>(
      `SELECT ${CANDIDATE_COLUMNS}, ts_rank_cd(c.tsv, q)::float8 AS score
       FROM faq_chunks c
       JOIN faq_documents d ON d.id = c.document_id,
            to_tsquery('simple', $1) q
       WHERE ${SEARCHABLE} AND c.tsv @@ q
       ORDER BY score DESC, c.id
       LIMIT $2`,
      [tsquery, limit],
    );
    return rows;
  }

  /** Chỉ so với vector cùng model (ADR-0026 quyết định 6: vector khác model không so sánh được). */
  async searchVector(vector: number[], model: string, limit: number): Promise<KbCandidate[]> {
    const { rows } = await this.pool.query<KbCandidate>(
      `SELECT ${CANDIDATE_COLUMNS}, (1 - (c.embedding <=> $1::vector))::float8 AS score
       FROM faq_chunks c
       JOIN faq_documents d ON d.id = c.document_id
       WHERE ${SEARCHABLE} AND c.embedding IS NOT NULL AND c.embedding_model = $2
       ORDER BY c.embedding <=> $1::vector, c.id
       LIMIT $3`,
      [toVectorLiteral(vector), model, limit],
    );
    return rows;
  }

  private async inTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error: unknown) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}
