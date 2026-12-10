import { DEFAULT_WEIGHTS, type HybridWeights } from "../scoring";
import { selectBest, simplexGrid, type GridResult } from "./grid";
import { evaluateRankings, type RankingMetrics } from "./metrics";
import { buildPairComponents, recommendAll, type MethodName } from "./methods";
import { historiesOf, leaveLastOut } from "./split";
import type { EvalDataset } from "./types";

export const TOP_K = 10;

export interface MethodResult {
  method: MethodName;
  label: string;
  weights: HybridWeights | null;
  metrics: RankingMetrics;
}

export interface OfflineEvalReport {
  dataset: string;
  synthetic: boolean;
  seed: number | null;
  stats: { items: number; users: number; interactions: number };
  grid: {
    validationUsers: number;
    combos: number;
    best: GridResult;
    defaultWeights: GridResult;
    top: GridResult[];
  };
  test: MethodResult[];
}

/**
 * Leave-last-out hai tầng: mục cuối của mỗi người dùng là test; trên phần còn lại, mục áp chót là
 * validation để chọn α/β/γ. Mục test không bao giờ dùng để chọn tham số (AI_PLAN §8).
 */
export function runOfflineEval(dataset: EvalDataset, randomSeed: number): OfflineEvalReport {
  const catalogSize = dataset.items.length;
  const testSplit = leaveLastOut(dataset.interactions);
  const validationSplit = leaveLastOut(testSplit.train);

  const validationComponents = buildPairComponents(dataset.items, validationSplit.train);
  const validationHistories = historiesOf(validationSplit.train);
  const gridResults: GridResult[] = simplexGrid().map((weights) => ({
    weights,
    metrics: evaluateRankings(
      recommendAll(
        "Hybrid",
        validationComponents,
        validationHistories,
        validationSplit.targets.keys(),
        TOP_K,
        { weights },
      ),
      validationSplit.targets,
      catalogSize,
    ),
  }));
  const best = selectBest(gridResults);
  const defaultWeights = selectBest(
    gridResults.filter(
      (r) =>
        Math.abs(r.weights.alpha - DEFAULT_WEIGHTS.alpha) < 1e-9 &&
        Math.abs(r.weights.beta - DEFAULT_WEIGHTS.beta) < 1e-9,
    ),
  );
  const top = [...gridResults]
    .sort((a, b) => b.metrics.hr10 - a.metrics.hr10 || b.metrics.mrr10 - a.metrics.mrr10)
    .slice(0, 5);

  const components = buildPairComponents(dataset.items, testSplit.train);
  const histories = historiesOf(testSplit.train);
  const users = [...testSplit.targets.keys()];
  const run = (
    method: MethodName,
    label: string,
    weights: HybridWeights | null = null,
  ): MethodResult => ({
    method,
    label,
    weights,
    metrics: evaluateRankings(
      recommendAll(method, components, histories, users, TOP_K, {
        weights: weights ?? undefined,
        seed: randomSeed,
      }),
      testSplit.targets,
      catalogSize,
    ),
  });

  return {
    dataset: dataset.name,
    synthetic: dataset.synthetic,
    seed: dataset.seed,
    stats: {
      items: catalogSize,
      users: new Set(dataset.interactions.map((e) => e.userId)).size,
      interactions: dataset.interactions.length,
    },
    grid: {
      validationUsers: validationSplit.targets.size,
      combos: gridResults.length,
      best,
      defaultWeights,
      top,
    },
    test: [
      run("Random", "Random"),
      run("Popularity", "Popularity"),
      run("Content", "Content (TF-IDF)"),
      run("Hybrid", "Hybrid mặc định", DEFAULT_WEIGHTS),
      run("Hybrid", "Hybrid theo grid", best.weights),
    ],
  };
}
