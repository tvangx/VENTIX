import {
  FOR_YOU_HISTORY_LIMIT,
  PERSONAL_REASONS,
  rankForYou,
  REASON_CODES,
  type NeighborEdge,
  type ReasonCode,
} from "../for-you";
import { hybridScore, NEIGHBORS_PER_ITEM, type HybridWeights, type Ranked } from "../scoring";
import { evaluateRankings, type RankingMetrics } from "./metrics";
import { buildPairComponents, type PairComponents } from "./methods";
import { historiesOf, leaveLastOut } from "./split";
import type { EvalDataset } from "./types";

/** Nhóm người dùng theo số item trong lịch sử train (HR@K theo người dùng, AI-10). */
export const HISTORY_BUCKETS = [
  { label: "1–2", min: 1, max: 2 },
  { label: "3–5", min: 3, max: 5 },
  { label: "6–10", min: 6, max: 10 },
  { label: ">10", min: 11, max: Infinity },
] as const;

export interface ForYouEvalResult {
  label: string;
  weights: HybridWeights;
  metrics: RankingMetrics;
  byHistoryLength: Array<{ bucket: string; users: number; hr10: number; mrr10: number }>;
  /** Tỷ lệ vị trí trong top-10 theo mã lý do (tổng = 1). */
  reasonShare: Record<ReasonCode, number>;
  /** Tỷ lệ vị trí có lý do cá nhân (`SIMILAR_TO`, `ALSO_BOUGHT`, `CATEGORY`). */
  personalReasonShare: number;
}

/**
 * Mô phỏng `item_neighbors` của production từ thành phần cặp của eval: giữ cặp có content hoặc đồng
 * mua > 0, xếp theo điểm lai và giữ top `NEIGHBORS_PER_ITEM` (giống `computeNeighbors`).
 */
export function neighborEdges(
  components: PairComponents,
  weights: HybridWeights,
  k = NEIGHBORS_PER_ITEM,
): Map<string, NeighborEdge[]> {
  const out = new Map<string, NeighborEdge[]>();
  components.ids.forEach((itemId, i) => {
    const edges = (components.candidates[i] ?? [])
      .filter((c) => c.content > 0 || c.cooccur > 0)
      .map((c) => ({
        itemId,
        neighborId: components.ids[c.neighbor] as string,
        score: hybridScore(c.content, c.cooccur, components.popularity[c.neighbor] ?? 0, weights),
        contentScore: c.content,
        cooccurScore: c.cooccur,
        coBuyers: c.coBuyers,
      }))
      .sort((a, b) => b.score - a.score || a.neighborId.localeCompare(b.neighborId))
      .slice(0, k);
    out.set(itemId, edges);
  });
  return out;
}

/**
 * HR@K "Dành cho bạn" trên cùng split leave-last-out của AI-04, chạy đúng hàm production
 * `rankForYou`. Offline: thịnh hành = số lượt trong train (không suy giảm), "sắp diễn ra" = các item
 * còn lại theo id (không có ngày diễn ra), mọi tương tác coi như đã mua.
 */
export function runForYouEval(
  dataset: EvalDataset,
  settings: Array<{ label: string; weights: HybridWeights }>,
  categoryOf: (id: string) => string | null = () => null,
  k = 10,
): ForYouEvalResult[] {
  const split = leaveLastOut(dataset.interactions);
  const components = buildPairComponents(dataset.items, split.train);
  const histories = historiesOf(split.train);
  const counts = new Map<string, number>();
  for (const { itemId } of split.train) counts.set(itemId, (counts.get(itemId) ?? 0) + 1);
  const trending: Ranked[] = [];
  const upcoming: Ranked[] = [];
  for (const id of components.popularRanking) {
    const score = counts.get(id) ?? 0;
    if (score > 0) trending.push({ id, score, source: "trending" });
    else upcoming.push({ id, score: 0, source: "upcoming" });
  }

  return settings.map(({ label, weights }) => {
    const edges = neighborEdges(components, weights);
    const recommendations = new Map<string, string[]>();
    const reasonCount = new Map<ReasonCode, number>(REASON_CODES.map((code) => [code, 0]));
    let slots = 0;
    for (const userId of split.targets.keys()) {
      // historiesOf trả theo thời gian tăng dần; rankForYou nhận gần nhất trước.
      const history = [...(histories.get(userId) ?? [])].reverse();
      const ranked = rankForYou(
        {
          history: history.map((id) => ({ id, categorySlug: categoryOf(id), purchased: true })),
          neighbors: history.slice(0, FOR_YOU_HISTORY_LIMIT).flatMap((id) => edges.get(id) ?? []),
          trending,
          upcoming,
          categoryOf,
          weights,
        },
        k,
      );
      recommendations.set(
        userId,
        ranked.map((r) => r.id),
      );
      for (const r of ranked)
        reasonCount.set(r.reason.code, (reasonCount.get(r.reason.code) ?? 0) + 1);
      slots += ranked.length;
    }

    const byHistoryLength = HISTORY_BUCKETS.map((bucket) => {
      const targets = new Map(
        [...split.targets].filter(([userId]) => {
          const n = histories.get(userId)?.length ?? 0;
          return n >= bucket.min && n <= bucket.max;
        }),
      );
      const m = evaluateRankings(recommendations, targets, dataset.items.length);
      return { bucket: bucket.label, users: m.users, hr10: m.hr10, mrr10: m.mrr10 };
    });
    const reasonShare = Object.fromEntries(
      REASON_CODES.map((code) => [code, slots ? (reasonCount.get(code) ?? 0) / slots : 0]),
    ) as Record<ReasonCode, number>;
    const personalReasonShare = REASON_CODES.filter((code) => PERSONAL_REASONS.has(code)).reduce(
      (sum, code) => sum + reasonShare[code],
      0,
    );
    return {
      label,
      weights,
      metrics: evaluateRankings(recommendations, split.targets, dataset.items.length),
      byHistoryLength,
      reasonShare,
      personalReasonShare,
    };
  });
}
