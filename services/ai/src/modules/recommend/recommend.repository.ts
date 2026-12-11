import type { Pool, PoolClient, QueryResultRow } from "pg";
import type { CategoryDef } from "./category";
import type { NeighborEdge } from "./for-you";
import type { InteractionKind, NeighborRow } from "./scoring";

/** Pool hoặc client đang giữ kết nối. */
interface Sql {
  query<R extends QueryResultRow>(text: string, values?: unknown[]): Promise<{ rows: R[] }>;
}

/** Sự kiện/merch đang hiện (chưa bị ẩn, chưa hủy). */
export interface ItemRow {
  id: string;
  item_type: "EVENT" | "MERCH";
  ref_id: string;
  title: string;
  category_slug: string | null;
  starts_at: Date | null;
  sale_ends_at: Date | null;
  /** Chỉ có với MERCH. */
  event_ref_id: string | null;
  available: number;
}

export interface InteractionRow {
  itemId: string;
  kind: InteractionKind;
  createdAt: Date;
}

const ITEM_COLUMNS = `
  id, item_type, ref_id, title, category_slug, starts_at,
  (metadata->>'sale_ends_at')::timestamptz AS sale_ends_at,
  metadata->>'event_id' AS event_ref_id,
  COALESCE((metadata->>'available')::int, 0) AS available`;

const VISIBLE = `status = 'ACTIVE' AND NOT (metadata ? 'cancelled')`;

/** Tối đa số tương tác đọc khi tính thịnh hành (chặn truy vấn phình khi dữ liệu lớn). */
const MAX_TRENDING_ROWS = 50_000;

/** Tối đa số sự kiện khác nhau đọc từ lịch sử một người dùng ("Dành cho bạn"). */
const MAX_HISTORY_ROWS = 200;

export interface UserHistoryRow {
  id: string;
  ref_id: string;
  title: string;
  category_slug: string | null;
  purchased: boolean;
  last_at: Date;
}

/** pgvector trả vector dạng văn bản "[0.1,0.2,...]". */
function parseVector(text: string | null): number[] | null {
  if (!text) return null;
  return text
    .slice(1, -1)
    .split(",")
    .map((value) => Number(value));
}

export function toVectorLiteral(vector: number[]): string {
  return `[${vector.join(",")}]`;
}

/** Truy vấn đọc cho API gợi ý. */
export class RecommendReader {
  constructor(private readonly db: Sql) {}

  async visibleItems(itemType: "EVENT" | "MERCH"): Promise<ItemRow[]> {
    const { rows } = await this.db.query<ItemRow>(
      `SELECT ${ITEM_COLUMNS} FROM items WHERE item_type = $1 AND ${VISIBLE}`,
      [itemType],
    );
    return rows;
  }

  /** Item EVENT theo id sự kiện (kể cả đã ẩn: vẫn dùng được thể loại để dự phòng). */
  async eventByRef(eventId: string): Promise<{ id: string; category_slug: string | null } | null> {
    const { rows } = await this.db.query<{ id: string; category_slug: string | null }>(
      `SELECT id, category_slug FROM items WHERE item_type = 'EVENT' AND ref_id = $1::uuid`,
      [eventId],
    );
    return rows[0] ?? null;
  }

  async neighborsOf(itemId: string): Promise<Array<{ neighbor_id: string; score: number }>> {
    const { rows } = await this.db.query<{ neighbor_id: string; score: number }>(
      `SELECT neighbor_id, score FROM item_neighbors WHERE item_id = $1::uuid ORDER BY score DESC`,
      [itemId],
    );
    return rows;
  }

  /**
   * Sự kiện người dùng đã tương tác (xem/click/mua), gần nhất trước, kể cả sự kiện đã ẩn (vẫn là
   * mốc giải thích và vẫn bị loại khỏi gợi ý). Chỉ đọc theo `user_id` lấy từ JWT (AI-10).
   */
  async userEventHistory(userId: string, limit = MAX_HISTORY_ROWS): Promise<UserHistoryRow[]> {
    const { rows } = await this.db.query<UserHistoryRow>(
      `SELECT it.id, it.ref_id, it.title, it.category_slug,
              bool_or(x.kind = 'PURCHASE') AS purchased, max(x.created_at) AS last_at
         FROM interactions x
         JOIN items it ON it.id = x.item_id AND it.item_type = 'EVENT'
        WHERE x.user_id = $1::uuid
        GROUP BY it.id
        ORDER BY last_at DESC, it.id
        LIMIT $2`,
      [userId, limit],
    );
    return rows;
  }

  async neighborsOfMany(itemIds: string[]): Promise<NeighborEdge[]> {
    if (itemIds.length === 0) return [];
    const { rows } = await this.db.query<{
      item_id: string;
      neighbor_id: string;
      score: number;
      content_score: number;
      cooccur_score: number;
    }>(
      `SELECT item_id, neighbor_id, score, content_score, cooccur_score
         FROM item_neighbors WHERE item_id = ANY($1::uuid[])`,
      [itemIds],
    );
    return rows.map((row) => ({
      itemId: row.item_id,
      neighborId: row.neighbor_id,
      score: row.score,
      contentScore: row.content_score,
      cooccurScore: row.cooccur_score,
    }));
  }

  /**
   * Số người dùng khác nhau đã MUA cả hai item của từng cặp (cùng định nghĩa đồng mua của job:
   * PURCHASE có `user_id`). Chỉ trả số đếm, không trả id người dùng. Khóa map: `${a}:${b}`.
   */
  async coBuyerCounts(pairs: Array<[string, string]>): Promise<Map<string, number>> {
    if (pairs.length === 0) return new Map();
    const { rows } = await this.db.query<{ item_id: string; neighbor_id: string; buyers: number }>(
      `SELECT p.a AS item_id, p.b AS neighbor_id, count(DISTINCT x.user_id)::int AS buyers
         FROM unnest($1::uuid[], $2::uuid[]) AS p(a, b)
         JOIN interactions x ON x.item_id = p.a AND x.kind = 'PURCHASE' AND x.user_id IS NOT NULL
         JOIN interactions y ON y.item_id = p.b AND y.kind = 'PURCHASE' AND y.user_id = x.user_id
        GROUP BY p.a, p.b`,
      [pairs.map(([a]) => a), pairs.map(([, b]) => b)],
    );
    return new Map(rows.map((row) => [`${row.item_id}:${row.neighbor_id}`, row.buyers]));
  }

  async interactionsSince(since: Date): Promise<InteractionRow[]> {
    const { rows } = await this.db.query<{
      item_id: string;
      kind: InteractionKind;
      created_at: Date;
    }>(
      `SELECT item_id, kind, created_at FROM interactions WHERE created_at >= $1
       ORDER BY created_at DESC LIMIT ${MAX_TRENDING_ROWS}`,
      [since],
    );
    return rows.map((row) => ({ itemId: row.item_id, kind: row.kind, createdAt: row.created_at }));
  }

  async categories(): Promise<CategoryDef[]> {
    const { rows } = await this.db.query<CategoryDef>(
      `SELECT slug, name, wikidata_ids, keywords FROM categories ORDER BY slug`,
    );
    return rows;
  }
}

/** Dữ liệu đầu vào của một lượt job. */
export interface RecoSnapshot {
  events: Array<{
    id: string;
    text: string;
    embedding: number[] | null;
    category_slug: string | null;
  }>;
  merch: Array<{ id: string; event_item_id: string | null; category_slug: string | null }>;
  categories: CategoryDef[];
  purchases: Array<{ userId: string; itemId: string }>;
  interactions: InteractionRow[];
}

export interface EmbeddingTask {
  id: string;
  version: number;
  text: string;
}

/** Kết nối đang giữ khóa job; mọi bước của một lượt chạy đi qua đây. */
export interface RecoLease {
  itemsMissingEmbedding(limit: number): Promise<EmbeddingTask[]>;
  saveEmbedding(task: EmbeddingTask, vector: number[], model: string): Promise<void>;
  loadSnapshot(since: Date): Promise<RecoSnapshot>;
  /** Ghi thể loại + thay toàn bộ hàng xóm trong MỘT transaction (API đọc bản cũ tới khi commit). */
  saveResults(
    categories: Map<string, string | null>,
    neighbors: NeighborRow[],
    algoVersion: string,
  ): Promise<void>;
  release(): Promise<void>;
}

export interface RecoStore {
  /** `null` khi một instance khác đang chạy job. */
  acquire(): Promise<RecoLease | null>;
}

const JOB_LOCK_KEY = "ai-reco-rebuild";

class PgRecoLease implements RecoLease {
  constructor(private readonly client: PoolClient) {}

  async itemsMissingEmbedding(limit: number): Promise<EmbeddingTask[]> {
    const { rows } = await this.client.query<EmbeddingTask>(
      `SELECT id, version, title || E'\\n' || content AS text FROM items
       WHERE ${VISIBLE} AND embedding IS NULL AND content <> ''
       ORDER BY updated_at DESC LIMIT $1`,
      [limit],
    );
    return rows;
  }

  async saveEmbedding(task: EmbeddingTask, vector: number[], model: string): Promise<void> {
    // version không đổi = nội dung chưa bị ingest sửa trong lúc gọi Embedder; đổi thì bỏ, lượt sau tính lại.
    await this.client.query(
      `UPDATE items SET embedding = $3::vector, embedding_model = $4
       WHERE id = $1::uuid AND version = $2 AND embedding IS NULL`,
      [task.id, task.version, toVectorLiteral(vector), model],
    );
  }

  async loadSnapshot(since: Date): Promise<RecoSnapshot> {
    const reader = new RecommendReader(this.client);
    const events = await this.client.query<{
      id: string;
      text: string;
      embedding: string | null;
      category_slug: string | null;
    }>(
      `SELECT id, title || E'\\n' || content AS text, embedding::text AS embedding, category_slug
       FROM items WHERE item_type = 'EVENT' AND ${VISIBLE} ORDER BY id`,
    );
    const merch = await this.client.query<{
      id: string;
      event_item_id: string | null;
      category_slug: string | null;
    }>(
      `SELECT m.id, e.id AS event_item_id, m.category_slug FROM items m
       LEFT JOIN items e ON e.item_type = 'EVENT' AND e.ref_id::text = m.metadata->>'event_id'
       WHERE m.item_type = 'MERCH' AND m.status = 'ACTIVE' AND NOT (m.metadata ? 'cancelled')`,
    );
    const purchases = await this.client.query<{ user_id: string; item_id: string }>(
      `SELECT DISTINCT i.user_id, i.item_id FROM interactions i
       JOIN items it ON it.id = i.item_id AND it.item_type = 'EVENT'
       WHERE i.kind = 'PURCHASE' AND i.user_id IS NOT NULL`,
    );
    return {
      events: events.rows.map((row) => ({ ...row, embedding: parseVector(row.embedding) })),
      merch: merch.rows,
      categories: await reader.categories(),
      purchases: purchases.rows.map((row) => ({ userId: row.user_id, itemId: row.item_id })),
      interactions: await reader.interactionsSince(since),
    };
  }

  async saveResults(
    categories: Map<string, string | null>,
    neighbors: NeighborRow[],
    algoVersion: string,
  ): Promise<void> {
    await this.client.query("BEGIN");
    try {
      const ids = [...categories.keys()];
      const slugs = ids.map((id) => categories.get(id) ?? null);
      await this.client.query(
        `UPDATE items i SET category_slug = c.slug, updated_at = now()
         FROM unnest($1::uuid[], $2::text[]) AS c(id, slug)
         WHERE i.id = c.id AND i.category_slug IS DISTINCT FROM c.slug`,
        [ids, slugs],
      );
      await this.client.query("DELETE FROM item_neighbors");
      if (neighbors.length) {
        await this.client.query(
          `INSERT INTO item_neighbors (item_id, neighbor_id, score, content_score, cooccur_score, algo_version)
           SELECT t.item_id, t.neighbor_id, t.score, t.content_score, t.cooccur_score, $6::text
           FROM unnest($1::uuid[], $2::uuid[], $3::real[], $4::real[], $5::real[])
             AS t(item_id, neighbor_id, score, content_score, cooccur_score)`,
          [
            neighbors.map((n) => n.itemId),
            neighbors.map((n) => n.neighborId),
            neighbors.map((n) => n.score),
            neighbors.map((n) => n.contentScore),
            neighbors.map((n) => n.cooccurScore),
            algoVersion,
          ],
        );
      }
      await this.client.query("COMMIT");
    } catch (error) {
      await this.client.query("ROLLBACK");
      throw error;
    }
  }

  async release(): Promise<void> {
    try {
      await this.client.query("SELECT pg_advisory_unlock(hashtextextended($1, 0))", [JOB_LOCK_KEY]);
    } finally {
      this.client.release();
    }
  }
}

/**
 * Khóa advisory mức phiên trên một kết nối riêng: hai instance (hoặc hẹn giờ + CLI) không chạy chồng.
 * Không giữ transaction trong lúc gọi Embedder (gọi mạng chậm).
 */
export class PgRecoStore implements RecoStore {
  constructor(private readonly pool: Pool) {}

  async acquire(): Promise<RecoLease | null> {
    const client = await this.pool.connect();
    try {
      const { rows } = await client.query<{ locked: boolean }>(
        "SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS locked",
        [JOB_LOCK_KEY],
      );
      if (rows[0]?.locked) return new PgRecoLease(client);
    } catch (error) {
      client.release();
      throw error;
    }
    client.release();
    return null;
  }
}
