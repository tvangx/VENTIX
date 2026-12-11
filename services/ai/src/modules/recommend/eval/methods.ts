import {
  DEFAULT_WEIGHTS,
  hybridScore,
  normalizeByMax,
  pickWithFallback,
  type Ranked,
  type HybridWeights,
} from "../scoring";
import { buildTfIdf } from "../text";
import { mulberry32 } from "./rng";
import type { EvalInteraction, EvalItem } from "./types";

/** Số hàng xóm giữ cho mỗi item theo từng thành phần (content, đồng mua). */
export const PAIR_TOP_M = 50;
/** Chỉ dùng tối đa H item gần nhất trong lịch sử khi chấm điểm người dùng. */
export const HISTORY_LIMIT = 20;

export const CONTENT_ONLY: HybridWeights = { alpha: 1, beta: 0, gamma: 0 };

interface PairCandidate {
  neighbor: number;
  content: number;
  cooccur: number;
  /** n_ij: số người dùng khác nhau có cả hai item (ngưỡng lý do `ALSO_BOUGHT`, AI-10). */
  coBuyers: number;
}

/**
 * Thành phần điểm lai tính sẵn một lần trên tập train, để grid α/β/γ chỉ phải tính lại
 * `hybridScore`. Công thức giống production (`scoring.ts`): content = cosine TF-IDF (offline không có
 * embedding), đồng mua = n_ij / √(n_i·n_j) theo người dùng, popularity = số lượt / max.
 */
export interface PairComponents {
  ids: string[];
  index: Map<string, number>;
  candidates: PairCandidate[][];
  popularity: Float64Array;
  /** Item xếp theo số lượt trong train giảm dần (baseline Popularity và phần bù khi thiếu ứng viên). */
  popularRanking: string[];
}

function topIndices(acc: Float64Array, touched: number[], self: number, m: number): number[] {
  return touched
    .filter((j) => j !== self && (acc[j] ?? 0) > 0)
    .sort((a, b) => (acc[b] ?? 0) - (acc[a] ?? 0) || a - b)
    .slice(0, m);
}

export function buildPairComponents(
  items: EvalItem[],
  train: EvalInteraction[],
  topM = PAIR_TOP_M,
): PairComponents {
  const ids = items.map((item) => item.id);
  const index = new Map(ids.map((id, i) => [id, i]));
  const n = ids.length;

  // Content: cosine TF-IDF qua chỉ mục ngược (chỉ cặp có chung token), tương đương cosineSparse.
  const vectors = buildTfIdf(items.map((item) => item.text));
  const postings = new Map<string, Array<[number, number]>>();
  vectors.forEach((vector, i) => {
    for (const [token, weight] of vector) {
      const list = postings.get(token) ?? [];
      list.push([i, weight]);
      postings.set(token, list);
    }
  });
  const contentAcc = new Float64Array(n);
  const contentTop: Map<number, number>[] = [];
  vectors.forEach((vector, i) => {
    const touched: number[] = [];
    for (const [token, weight] of vector) {
      for (const [j, w] of postings.get(token) ?? []) {
        if (contentAcc[j] === 0) touched.push(j);
        contentAcc[j] = (contentAcc[j] ?? 0) + weight * w;
      }
    }
    contentTop.push(
      new Map(topIndices(contentAcc, touched, i, topM).map((j) => [j, contentAcc[j] ?? 0])),
    );
    for (const j of touched) contentAcc[j] = 0;
  });

  // Đồng mua theo người dùng khác nhau, đếm bằng mảng đặc để không giữ ma trận n×n.
  const usersOfItem: number[][] = Array.from({ length: n }, () => []);
  const itemsOfUser = new Map<string, Set<number>>();
  for (const { userId, itemId } of train) {
    const i = index.get(itemId);
    if (i === undefined) continue;
    const set = itemsOfUser.get(userId) ?? new Set<number>();
    set.add(i);
    itemsOfUser.set(userId, set);
  }
  const userLists = [...itemsOfUser.values()].map((set) => [...set]);
  userLists.forEach((list, u) => list.forEach((i) => usersOfItem[i]?.push(u)));
  const buyers = usersOfItem.map((users) => users.length);
  const pairAcc = new Float64Array(n);
  const cooccurTop: Map<number, number>[] = [];
  const coBuyersTop: Map<number, number>[] = [];
  for (let i = 0; i < n; i += 1) {
    const touched: number[] = [];
    for (const u of usersOfItem[i] ?? []) {
      for (const j of userLists[u] ?? []) {
        if (pairAcc[j] === 0) touched.push(j);
        pairAcc[j] = (pairAcc[j] ?? 0) + 1;
      }
    }
    const topJ = topIndices(pairAcc, touched, i, topM);
    const top = topJ.map((j): [number, number] => [
      j,
      (pairAcc[j] ?? 0) / Math.sqrt((buyers[i] ?? 1) * (buyers[j] ?? 1)),
    ]);
    cooccurTop.push(new Map(top));
    coBuyersTop.push(new Map(topJ.map((j): [number, number] => [j, pairAcc[j] ?? 0])));
    for (const j of touched) pairAcc[j] = 0;
  }

  const candidates = ids.map((_, i) => {
    const content = contentTop[i] ?? new Map<number, number>();
    const cooccur = cooccurTop[i] ?? new Map<number, number>();
    const coBuyers = coBuyersTop[i] ?? new Map<number, number>();
    const neighbors = new Set([...content.keys(), ...cooccur.keys()]);
    return [...neighbors].map((neighbor) => ({
      neighbor,
      content: content.get(neighbor) ?? 0,
      cooccur: cooccur.get(neighbor) ?? 0,
      coBuyers: coBuyers.get(neighbor) ?? 0,
    }));
  });

  const counts = new Map<string, number>(ids.map((id) => [id, 0]));
  for (const { itemId } of train) {
    if (counts.has(itemId)) counts.set(itemId, (counts.get(itemId) ?? 0) + 1);
  }
  const normalized = normalizeByMax(counts);
  const popularity = Float64Array.from(ids.map((id) => normalized.get(id) ?? 0));
  const popularRanking = [...ids].sort(
    (a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || a.localeCompare(b),
  );
  return { ids, index, candidates, popularity, popularRanking };
}

/** Baseline Popularity: item nhiều lượt nhất trong train mà người dùng chưa tương tác. */
export function recommendPopular(
  components: PairComponents,
  history: string[],
  k: number,
): string[] {
  const seen = new Set(history);
  const out: string[] = [];
  for (const id of components.popularRanking) {
    if (out.length >= k) break;
    if (!seen.has(id)) out.push(id);
  }
  return out;
}

/** Baseline Random: k item chưa tương tác, chọn đều theo PRNG có seed. */
export function recommendRandom(
  ids: string[],
  history: string[],
  k: number,
  random: () => number,
): string[] {
  const seen = new Set(history);
  const pool = ids.filter((id) => !seen.has(id));
  for (let i = 0; i < Math.min(k, pool.length); i += 1) {
    const j = i + Math.floor(random() * (pool.length - i));
    [pool[i], pool[j]] = [pool[j] as string, pool[i] as string];
  }
  return pool.slice(0, k);
}

/**
 * Content và Hybrid cho người dùng: điểm ứng viên = max điểm lai qua tối đa `HISTORY_LIMIT` item
 * gần nhất của lịch sử; thiếu ứng viên thì bù bằng Popularity, giống chuỗi cold start ở production
 * (`pickWithFallback`).
 */
export function recommendHybrid(
  components: PairComponents,
  history: string[],
  k: number,
  weights: HybridWeights,
): string[] {
  const seen = new Set(history);
  const best = new Map<number, number>();
  for (const itemId of history.slice(-HISTORY_LIMIT)) {
    const i = components.index.get(itemId);
    if (i === undefined) continue;
    for (const { neighbor, content, cooccur } of components.candidates[i] ?? []) {
      const score = hybridScore(content, cooccur, components.popularity[neighbor] ?? 0, weights);
      if (score > (best.get(neighbor) ?? -Infinity)) best.set(neighbor, score);
    }
  }
  const ranked = [...best]
    .map(([i, score]) => ({ id: components.ids[i] as string, score, source: "neighbors" as const }))
    // Điểm 0 (ví dụ chỉ có đồng mua khi β = 0) không phải tín hiệu: để phần bù Popularity lo.
    .filter((entry) => entry.score > 0 && !seen.has(entry.id))
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const popular = recommendPopular(components, history, k).map((id) => ({
    id,
    score: 0,
    source: "trending" as const,
  }));
  return pickWithFallback<Ranked>([ranked, popular], k, seen).map((entry) => entry.id);
}

export type MethodName = "Random" | "Popularity" | "Content" | "Hybrid";

/** Danh sách top-k cho mọi người dùng có mục giữ lại. */
export function recommendAll(
  method: MethodName,
  components: PairComponents,
  histories: Map<string, string[]>,
  users: Iterable<string>,
  k: number,
  options: { weights?: HybridWeights; seed?: number } = {},
): Map<string, string[]> {
  const random = mulberry32(options.seed ?? 0);
  const out = new Map<string, string[]>();
  for (const userId of users) {
    const history = histories.get(userId) ?? [];
    let list: string[];
    if (method === "Random") list = recommendRandom(components.ids, history, k, random);
    else if (method === "Popularity") list = recommendPopular(components, history, k);
    else if (method === "Content") list = recommendHybrid(components, history, k, CONTENT_ONLY);
    else list = recommendHybrid(components, history, k, options.weights ?? DEFAULT_WEIGHTS);
    out.set(userId, list);
  }
  return out;
}
