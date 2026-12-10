import { buildTfIdf, cosineDense, cosineSparse } from "./text";

/** Phiên bản thuật toán ghi vào `item_neighbors.algo_version`; đổi công thức thì tăng số. */
export const ALGO_VERSION = "hybrid-v1";

export interface HybridWeights {
  /** Trọng số nội dung (TF-IDF + embedding). */
  alpha: number;
  /** Trọng số đồng mua. */
  beta: number;
  /** Trọng số độ phổ biến; nhỏ để hạn chế thiên lệch phổ biến (AI_PLAN §9). */
  gamma: number;
}

/** Mặc định trước khi AI-04 chạy grid trên tập validation. */
export const DEFAULT_WEIGHTS: HybridWeights = { alpha: 0.6, beta: 0.3, gamma: 0.1 };

export type InteractionKind = "VIEW" | "CLICK" | "PURCHASE";

/** Trọng số theo loại tương tác khi tính thịnh hành. */
export const KIND_WEIGHTS: Record<InteractionKind, number> = { VIEW: 1, CLICK: 2, PURCHASE: 3 };

export const TRENDING_HALF_LIFE_HOURS = 72;
export const TRENDING_WINDOW_DAYS = 30;

/** Số hàng xóm tính sẵn mỗi item. */
export const NEIGHBORS_PER_ITEM = 20;

/** Điểm lai `α·content + β·cooccurrence + γ·popularity` (AI_PLAN §4, AI-03). */
export function hybridScore(
  content: number,
  cooccurrence: number,
  popularity: number,
  weights: HybridWeights = DEFAULT_WEIGHTS,
): number {
  return weights.alpha * content + weights.beta * cooccurrence + weights.gamma * popularity;
}

/**
 * Điểm nội dung: trung bình cosine TF-IDF và cosine embedding khi cả hai item có embedding;
 * thiếu embedding (Embedder lỗi, chưa embed) thì chỉ dùng TF-IDF.
 */
export function contentScore(tfidfCosine: number, embeddingCosine: number | null): number {
  return embeddingCosine === null ? tfidfCosine : 0.5 * tfidfCosine + 0.5 * embeddingCosine;
}

/**
 * Đồng mua item–item: n_ij / √(n_i · n_j), với n là số người dùng khác nhau đã mua.
 * Trả map đối xứng `a → b → điểm`.
 */
export function cooccurrenceScores(
  purchases: Array<{ userId: string; itemId: string }>,
): Map<string, Map<string, number>> {
  const byUser = new Map<string, Set<string>>();
  for (const { userId, itemId } of purchases) {
    const set = byUser.get(userId) ?? new Set<string>();
    set.add(itemId);
    byUser.set(userId, set);
  }
  const itemCount = new Map<string, number>();
  const pairCount = new Map<string, Map<string, number>>();
  for (const items of byUser.values()) {
    const list = [...items];
    for (const a of list) {
      itemCount.set(a, (itemCount.get(a) ?? 0) + 1);
      for (const b of list) {
        if (a === b) continue;
        const row = pairCount.get(a) ?? new Map<string, number>();
        row.set(b, (row.get(b) ?? 0) + 1);
        pairCount.set(a, row);
      }
    }
  }
  const scores = new Map<string, Map<string, number>>();
  for (const [a, row] of pairCount) {
    const out = new Map<string, number>();
    for (const [b, nab] of row) {
      out.set(b, nab / Math.sqrt((itemCount.get(a) ?? 1) * (itemCount.get(b) ?? 1)));
    }
    scores.set(a, out);
  }
  return scores;
}

/**
 * Thịnh hành có suy giảm theo thời gian: Σ w_kind · 2^(−tuổi / half-life).
 * Tương tác ngoài cửa sổ hoặc ở tương lai (lệch đồng hồ) bị bỏ qua.
 */
export function trendingScores(
  interactions: Array<{ itemId: string; kind: InteractionKind; createdAt: Date }>,
  now: Date,
  halfLifeHours = TRENDING_HALF_LIFE_HOURS,
  windowDays = TRENDING_WINDOW_DAYS,
): Map<string, number> {
  const scores = new Map<string, number>();
  const windowMs = windowDays * 86_400_000;
  for (const { itemId, kind, createdAt } of interactions) {
    const ageMs = now.getTime() - createdAt.getTime();
    if (ageMs < 0 || ageMs > windowMs) continue;
    const decay = Math.pow(2, -ageMs / 3_600_000 / halfLifeHours);
    scores.set(itemId, (scores.get(itemId) ?? 0) + KIND_WEIGHTS[kind] * decay);
  }
  return scores;
}

/** Chuẩn hóa về [0, 1] theo giá trị lớn nhất (popularity trong điểm lai). */
export function normalizeByMax(scores: Map<string, number>): Map<string, number> {
  const max = Math.max(0, ...scores.values());
  if (max === 0) return new Map([...scores].map(([id]) => [id, 0]));
  return new Map([...scores].map(([id, score]) => [id, score / max]));
}

export interface EligibilityInput {
  status: string;
  cancelled: boolean;
  startsAt: Date | null;
  /** Hết đợt bán cuối cùng; `null` khi catalog chưa cho biết (item cũ) thì chỉ dựa vào `startsAt`. */
  saleEndsAt: Date | null;
}

/** Sự kiện được gợi ý: đang hiện, chưa hủy, chưa diễn ra, chưa đóng bán. */
export function isRecommendable(item: EligibilityInput, now: Date): boolean {
  if (item.status !== "ACTIVE" || item.cancelled) return false;
  if (item.startsAt && item.startsAt.getTime() <= now.getTime()) return false;
  if (item.saleEndsAt && item.saleEndsAt.getTime() <= now.getTime()) return false;
  return true;
}

export interface NeighborInput {
  id: string;
  text: string;
  embedding: number[] | null;
}

export interface NeighborRow {
  itemId: string;
  neighborId: string;
  score: number;
  contentScore: number;
  cooccurScore: number;
}

/**
 * Top-K hàng xóm cho từng item theo điểm lai. Chỉ giữ cặp có tín hiệu nội dung hoặc đồng mua
 * (độ phổ biến một mình không tạo ra "tương tự"). O(n²): đủ cho catalog demo vài trăm item.
 */
export function computeNeighbors(
  items: NeighborInput[],
  cooccurrence: Map<string, Map<string, number>>,
  popularity: Map<string, number>,
  weights: HybridWeights = DEFAULT_WEIGHTS,
  k = NEIGHBORS_PER_ITEM,
): NeighborRow[] {
  const tfidf = buildTfIdf(items.map((item) => item.text));
  const rows: NeighborRow[] = [];
  items.forEach((item, i) => {
    const candidates: NeighborRow[] = [];
    items.forEach((other, j) => {
      if (i === j) return;
      const tfidfCos = cosineSparse(tfidf[i] ?? new Map(), tfidf[j] ?? new Map());
      const embCos =
        item.embedding && other.embedding ? cosineDense(item.embedding, other.embedding) : null;
      const content = Math.max(0, contentScore(tfidfCos, embCos));
      const cooccur = cooccurrence.get(item.id)?.get(other.id) ?? 0;
      if (content <= 0 && cooccur <= 0) return;
      const score = hybridScore(content, cooccur, popularity.get(other.id) ?? 0, weights);
      candidates.push({
        itemId: item.id,
        neighborId: other.id,
        score,
        contentScore: content,
        cooccurScore: cooccur,
      });
    });
    candidates.sort((a, b) => b.score - a.score || a.neighborId.localeCompare(b.neighborId));
    rows.push(...candidates.slice(0, k));
  });
  return rows;
}

export type RecommendationSource = "neighbors" | "trending" | "upcoming";

export interface Ranked {
  id: string;
  score: number;
  source: RecommendationSource;
}

/**
 * Cold start (UC-06 A1/A3): lấy lần lượt từ danh sách chính rồi các danh sách dự phòng, bỏ trùng và
 * bỏ id bị loại (ví dụ chính sự kiện đang xem), dừng khi đủ k.
 */
export function pickWithFallback<T extends Ranked = Ranked>(
  lists: T[][],
  k: number,
  exclude: Set<string> = new Set(),
): T[] {
  const seen = new Set(exclude);
  const out: T[] = [];
  for (const list of lists) {
    for (const entry of list) {
      if (out.length >= k) return out;
      if (seen.has(entry.id)) continue;
      seen.add(entry.id);
      out.push(entry);
    }
  }
  return out;
}

/** Merch: còn hàng (`available > 0`) đứng trước, sau đó theo điểm giảm dần (F6). */
export function rankMerch<T extends { available: number; score: number; id: string }>(
  merch: T[],
): T[] {
  return [...merch].sort(
    (a, b) =>
      Number(b.available > 0) - Number(a.available > 0) ||
      b.score - a.score ||
      a.id.localeCompare(b.id),
  );
}
