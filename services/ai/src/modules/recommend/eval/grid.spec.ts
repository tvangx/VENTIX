import { cooccurrenceScores } from "../scoring";
import { buildTfIdf, cosineSparse } from "../text";
import { selectBest, simplexGrid } from "./grid";
import type { RankingMetrics } from "./metrics";
import { buildPairComponents } from "./methods";

const metrics = (hr10: number, mrr10: number): RankingMetrics => ({
  users: 1,
  hr5: 0,
  hr10,
  p5: 0,
  p10: 0,
  r5: 0,
  r10: 0,
  mrr10,
  coverage10: 0,
});

describe("alpha/beta/gamma grid", () => {
  it("has 66 non-negative combos summing to 1 and includes the production default", () => {
    const grid = simplexGrid();
    expect(grid).toHaveLength(66);
    for (const w of grid) {
      expect(Math.min(w.alpha, w.beta, w.gamma)).toBeGreaterThanOrEqual(0);
      expect(w.alpha + w.beta + w.gamma).toBeCloseTo(1, 10);
    }
    expect(grid).toContainEqual({ alpha: 0.6, beta: 0.3, gamma: 0.1 });
  });

  it("selects by HR@10, then MRR@10, then closeness to the default", () => {
    const results = [
      { weights: { alpha: 1, beta: 0, gamma: 0 }, metrics: metrics(0.2, 0.1) },
      { weights: { alpha: 0, beta: 1, gamma: 0 }, metrics: metrics(0.3, 0.1) },
      { weights: { alpha: 0, beta: 0, gamma: 1 }, metrics: metrics(0.3, 0.2) },
      { weights: { alpha: 0.6, beta: 0.3, gamma: 0.1 }, metrics: metrics(0.3, 0.2) },
    ];
    expect(selectBest(results).weights).toEqual({ alpha: 0.6, beta: 0.3, gamma: 0.1 });
    expect(selectBest(results.slice(0, 2)).weights).toEqual({ alpha: 0, beta: 1, gamma: 0 });
  });

  it("precomputed components match the production TF-IDF cosine and co-purchase formula", () => {
    const items = [
      { id: "a", text: "nhạc pop sôi động" },
      { id: "b", text: "nhạc pop ballad" },
      { id: "c", text: "cải lương truyền thống" },
    ];
    const train = [
      { userId: "u1", itemId: "a", ts: 1 },
      { userId: "u1", itemId: "c", ts: 2 },
      { userId: "u2", itemId: "a", ts: 3 },
      { userId: "u2", itemId: "b", ts: 4 },
      { userId: "u3", itemId: "a", ts: 5 },
    ];
    const components = buildPairComponents(items, train);
    const tfidf = buildTfIdf(items.map((i) => i.text));
    const co = cooccurrenceScores(train);
    const ofA = components.candidates[0] ?? [];
    const b = ofA.find((c) => c.neighbor === 1);
    const c = ofA.find((x) => x.neighbor === 2);
    expect(b?.content).toBeCloseTo(cosineSparse(tfidf[0]!, tfidf[1]!), 10);
    expect(b?.cooccur).toBeCloseTo(co.get("a")?.get("b") ?? -1, 10);
    expect(c?.content).toBe(0);
    expect(c?.cooccur).toBeCloseTo(co.get("a")?.get("c") ?? -1, 10);
    expect(components.popularRanking[0]).toBe("a");
  });
});
