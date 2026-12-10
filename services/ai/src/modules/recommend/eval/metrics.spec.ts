import { evaluateRankings } from "./metrics";

describe("evaluateRankings", () => {
  it("computes HR/P/R@K, MRR@10 and coverage on a hand-checked case", () => {
    const recs = new Map([
      ["u1", ["a", "b", "c"]], // hit at rank 2
      ["u2", ["d", "e", "f", "g", "h", "i", "j"]], // hit at rank 7
      ["u3", ["a", "b"]], // miss
    ]);
    const targets = new Map([
      ["u1", "b"],
      ["u2", "j"],
      ["u3", "z"],
      ["u4", "a"], // no list → miss
    ]);
    const m = evaluateRankings(recs, targets, 20);
    expect(m.users).toBe(4);
    expect(m.hr5).toBeCloseTo(1 / 4);
    expect(m.hr10).toBeCloseTo(2 / 4);
    expect(m.p5).toBeCloseTo(1 / 4 / 5);
    expect(m.p10).toBeCloseTo(2 / 4 / 10);
    expect(m.r10).toBeCloseTo(m.hr10);
    expect(m.mrr10).toBeCloseTo((1 / 2 + 1 / 7) / 4);
    expect(m.coverage10).toBeCloseTo(10 / 20); // a..j
  });
});
