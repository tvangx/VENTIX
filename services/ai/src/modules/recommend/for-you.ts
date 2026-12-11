import { DEFAULT_WEIGHTS, type HybridWeights, pickWithFallback, type Ranked } from "./scoring";

/** Số item gần nhất trong lịch sử dùng làm hạt giống (giống `HISTORY_LIMIT` của eval AI-04). */
export const FOR_YOU_HISTORY_LIMIT = 20;
/** Số thể loại ưa thích dùng cho dự phòng `CATEGORY`. */
export const FOR_YOU_PREFERRED_CATEGORIES = 2;
/**
 * Chỉ nói "Người mua X cũng mua" khi có ít nhất ngần này người khác nhau đã mua cả hai: dưới ngưỡng thì
 * câu đó lộ cặp mua của một vài người cụ thể (review AI-10). Không ảnh hưởng xếp hạng.
 */
export const MIN_CO_BUYERS_FOR_REASON = 3;

/**
 * Mã lý do (F12). `SIMILAR_TO`/`ALSO_BOUGHT`/`TRENDING` có thể lấy từ thành phần trội của điểm lai
 * (`dominantReason`); `CATEGORY`/`TRENDING`/`UPCOMING` còn là chuỗi dự phòng cold start (UC-06 A3).
 */
export const REASON_CODES = [
  "SIMILAR_TO",
  "ALSO_BOUGHT",
  "CATEGORY",
  "TRENDING",
  "UPCOMING",
] as const;
export type ReasonCode = (typeof REASON_CODES)[number];

/** Lý do gắn với chính lịch sử/sở thích của người dùng (không phải danh sách chung). */
export const PERSONAL_REASONS: ReadonlySet<ReasonCode> = new Set([
  "SIMILAR_TO",
  "ALSO_BOUGHT",
  "CATEGORY",
]);

export interface HistoryEntry {
  id: string;
  categorySlug: string | null;
  /** Đã mua (PURCHASE); ngược lại là xem/click. */
  purchased: boolean;
}

/** Một hàng của `item_neighbors` (điểm lai + hai thành phần đã lưu khi job chạy). */
export interface NeighborEdge {
  itemId: string;
  neighborId: string;
  score: number;
  contentScore: number;
  cooccurScore: number;
  /** Số người khác nhau đã mua cả hai item; thiếu thì coi như 0 (không dùng lý do `ALSO_BOUGHT`). */
  coBuyers?: number;
}

export interface ForYouReason {
  code: ReasonCode;
  /** Item lịch sử cho điểm cao nhất (`SIMILAR_TO`, `ALSO_BOUGHT`). */
  anchorId?: string;
  /** Thể loại ưa thích (`CATEGORY`). */
  categorySlug?: string;
}

export interface ForYouRanked extends Ranked {
  reason: ForYouReason;
}

export interface ForYouInput {
  /** Mọi sự kiện người dùng đã tương tác, gần nhất trước. Tất cả đều bị loại khỏi kết quả. */
  history: HistoryEntry[];
  /** Hàng xóm của các item lịch sử, đã lọc chỉ còn sự kiện được gợi ý. */
  neighbors: NeighborEdge[];
  /** Thịnh hành chung (điểm > 0, giảm dần), rồi sắp diễn ra: chỉ gồm sự kiện được gợi ý. */
  trending: Ranked[];
  upcoming: Ranked[];
  categoryOf: (id: string) => string | null;
  /** Trọng số job đã dùng để tính `item_neighbors.score`; dùng để tách đóng góp của từng thành phần. */
  weights?: HybridWeights;
}

/** Thể loại hay tương tác nhất (mua tính 3, xem/click tính 1), hòa thì theo slug. */
export function preferredCategories(
  history: HistoryEntry[],
  limit = FOR_YOU_PREFERRED_CATEGORIES,
): string[] {
  const weight = new Map<string, number>();
  for (const entry of history) {
    if (!entry.categorySlug) continue;
    weight.set(
      entry.categorySlug,
      (weight.get(entry.categorySlug) ?? 0) + (entry.purchased ? 3 : 1),
    );
  }
  return [...weight]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([slug]) => slug);
}

/**
 * Lý do = thành phần đóng góp lớn nhất của điểm lai đã lưu: α·content → `SIMILAR_TO`,
 * β·đồng mua → `ALSO_BOUGHT`, γ·popularity (= score − hai phần kia) → `TRENDING` không có mốc, vì độ
 * phổ biến không liên quan tới lịch sử người dùng (review AI-10). Đồng mua chỉ được làm lý do khi có
 * ít nhất `MIN_CO_BUYERS_FOR_REASON` người mua chung; dưới ngưỡng thì chọn giữa content và popularity
 * (mốc vẫn là item lịch sử: "Vì bạn đã xem/mua X" vẫn đúng, chỉ không nói tới người mua khác).
 */
export function dominantReason(edge: NeighborEdge, weights: HybridWeights): ForYouReason {
  const content = weights.alpha * edge.contentScore;
  const cooccur =
    (edge.coBuyers ?? 0) >= MIN_CO_BUYERS_FOR_REASON ? weights.beta * edge.cooccurScore : 0;
  const popularity =
    edge.score - weights.alpha * edge.contentScore - weights.beta * edge.cooccurScore;
  if (popularity > content && popularity > cooccur) return { code: "TRENDING" };
  return { code: cooccur > content ? "ALSO_BOUGHT" : "SIMILAR_TO", anchorId: edge.itemId };
}

/**
 * "Dành cho bạn" (AI-10). Điểm ứng viên = điểm lai lớn nhất so với tối đa `FOR_YOU_HISTORY_LIMIT` item
 * gần nhất (giống Hybrid của eval AI-04); item lịch sử cho điểm đó là mốc giải thích. Lý do là thành
 * phần trội (`dominantReason`). Thiếu ứng viên thì bù bằng
 * thịnh hành theo thể loại ưa thích → thịnh hành → sắp diễn ra. Không trả item đã có trong lịch sử.
 */
export function rankForYou(input: ForYouInput, k: number): ForYouRanked[] {
  const weights = input.weights ?? DEFAULT_WEIGHTS;
  const seeds = input.history.slice(0, FOR_YOU_HISTORY_LIMIT);
  const seedOrder = new Map(seeds.map((entry, i) => [entry.id, i]));
  const best = new Map<string, { edge: NeighborEdge; order: number }>();
  for (const edge of input.neighbors) {
    const order = seedOrder.get(edge.itemId);
    if (order === undefined || edge.score <= 0) continue;
    const current = best.get(edge.neighborId);
    // Hòa điểm thì giữ mốc gần đây hơn (thứ tự nhỏ hơn) để lý do ổn định.
    if (
      !current ||
      edge.score > current.edge.score ||
      (edge.score === current.edge.score && order < current.order)
    ) {
      best.set(edge.neighborId, { edge, order });
    }
  }
  const personal: ForYouRanked[] = [...best.values()]
    .map(({ edge }) => ({
      id: edge.neighborId,
      score: edge.score,
      source: "neighbors" as const,
      reason: dominantReason(edge, weights),
    }))
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));

  const byCategory: ForYouRanked[][] = preferredCategories(input.history).map((slug) =>
    input.trending
      .filter((r) => input.categoryOf(r.id) === slug)
      .map((r) => ({ ...r, reason: { code: "CATEGORY" as const, categorySlug: slug } })),
  );
  const trending = input.trending.map((r) => ({ ...r, reason: { code: "TRENDING" as const } }));
  const upcoming = input.upcoming.map((r) => ({ ...r, reason: { code: "UPCOMING" as const } }));
  const exclude = new Set(input.history.map((entry) => entry.id));
  return pickWithFallback<ForYouRanked>([personal, ...byCategory, trending, upcoming], k, exclude);
}

/** Câu giải thích hiển thị cho người dùng (tiêu đề là tiêu đề sự kiện công khai, không có PII). */
export function reasonText(
  reason: ForYouReason,
  anchor?: { title: string; purchased: boolean },
  categoryName?: string,
): string {
  switch (reason.code) {
    case "SIMILAR_TO":
      return anchor
        ? `Vì bạn đã ${anchor.purchased ? "mua vé" : "xem"} “${anchor.title}”`
        : "Tương tự sự kiện bạn đã quan tâm";
    case "ALSO_BOUGHT":
      return anchor
        ? `Người mua vé “${anchor.title}” cũng mua vé sự kiện này`
        : "Thường được mua cùng sự kiện bạn đã quan tâm";
    case "CATEGORY":
      return `Vì bạn quan tâm thể loại ${categoryName ?? reason.categorySlug ?? ""}`.trim();
    case "TRENDING":
      return "Đang thịnh hành";
    case "UPCOMING":
      return "Sắp diễn ra";
  }
}
