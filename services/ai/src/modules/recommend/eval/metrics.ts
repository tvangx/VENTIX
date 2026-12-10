/** Chỉ số top-K cho leave-last-out (mỗi người dùng đúng 1 mục giữ lại). */
export interface RankingMetrics {
  users: number;
  hr5: number;
  hr10: number;
  /** P@K = số mục đúng trong top-K / K. Với 1 mục giữ lại: P@K = HR@K / K. */
  p5: number;
  p10: number;
  /** R@K = số mục đúng trong top-K / số mục giữ lại. Với 1 mục giữ lại: R@K = HR@K. */
  r5: number;
  r10: number;
  /** MRR@10: 1/hạng nếu mục giữ lại nằm trong top-10, ngược lại 0. */
  mrr10: number;
  /** Coverage@10: số item khác nhau xuất hiện trong mọi top-10 / số item của catalog. */
  coverage10: number;
}

/**
 * Tính chỉ số trên mọi người dùng có mục giữ lại; người dùng không có danh sách gợi ý tính là trượt.
 */
export function evaluateRankings(
  recommendations: Map<string, string[]>,
  targets: Map<string, string>,
  catalogSize: number,
): RankingMetrics {
  let hit5 = 0;
  let hit10 = 0;
  let reciprocal = 0;
  const shown = new Set<string>();
  for (const [userId, target] of targets) {
    const top10 = (recommendations.get(userId) ?? []).slice(0, 10);
    top10.forEach((id) => shown.add(id));
    const rank = top10.indexOf(target);
    if (rank < 0) continue;
    hit10 += 1;
    if (rank < 5) hit5 += 1;
    reciprocal += 1 / (rank + 1);
  }
  const users = targets.size;
  const hr5 = users ? hit5 / users : 0;
  const hr10 = users ? hit10 / users : 0;
  return {
    users,
    hr5,
    hr10,
    p5: hr5 / 5,
    p10: hr10 / 10,
    r5: hr5,
    r10: hr10,
    mrr10: users ? reciprocal / users : 0,
    coverage10: catalogSize ? shown.size / catalogSize : 0,
  };
}
