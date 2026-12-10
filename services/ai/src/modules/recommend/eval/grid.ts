import { DEFAULT_WEIGHTS, type HybridWeights } from "../scoring";
import type { RankingMetrics } from "./metrics";

/** Mọi bộ α/β/γ ≥ 0 có tổng 1 trên lưới bước `1/steps` (steps = 10 → 66 bộ). */
export function simplexGrid(steps = 10): HybridWeights[] {
  const grid: HybridWeights[] = [];
  for (let a = 0; a <= steps; a += 1) {
    for (let b = 0; a + b <= steps; b += 1) {
      const c = steps - a - b;
      grid.push({ alpha: a / steps, beta: b / steps, gamma: c / steps });
    }
  }
  return grid;
}

export interface GridResult {
  weights: HybridWeights;
  metrics: RankingMetrics;
}

const distanceToDefault = (w: HybridWeights): number =>
  Math.abs(w.alpha - DEFAULT_WEIGHTS.alpha) +
  Math.abs(w.beta - DEFAULT_WEIGHTS.beta) +
  Math.abs(w.gamma - DEFAULT_WEIGHTS.gamma);

/**
 * Bộ tốt nhất trên validation: HR@10 cao nhất, hòa thì MRR@10 cao hơn, vẫn hòa thì bộ gần mặc định
 * hơn (không đổi tham số khi không có bằng chứng).
 */
export function selectBest(results: GridResult[]): GridResult {
  const sorted = [...results].sort(
    (a, b) =>
      b.metrics.hr10 - a.metrics.hr10 ||
      b.metrics.mrr10 - a.metrics.mrr10 ||
      distanceToDefault(a.weights) - distanceToDefault(b.weights),
  );
  const best = sorted[0];
  if (!best) throw new Error("grid is empty");
  return best;
}
