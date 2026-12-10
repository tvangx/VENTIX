import { lexicalQuery } from "./kb.repository";
import { fuseRrf, retrievalMetrics } from "./rrf";

describe("fuseRrf", () => {
  it("ranks an item found by both lists above items found by one list", () => {
    const fused = fuseRrf([
      ["a", "b", "c"],
      ["d", "b", "e"],
    ]);
    expect(fused[0]).toEqual({ id: "b", score: 2 / 62, ranks: [2, 2] });
    expect(fused.map((f) => f.id)).toEqual(["b", "a", "d", "c", "e"]);
  });

  it("breaks score ties by first appearance so results are deterministic", () => {
    expect(fuseRrf([["x"], ["y"]]).map((f) => f.id)).toEqual(["x", "y"]);
    expect(fuseRrf([["y"], ["x"]]).map((f) => f.id)).toEqual(["y", "x"]);
  });
});

describe("retrievalMetrics", () => {
  it("computes hit@k and MRR, accepting any of several correct chunks", () => {
    const m = retrievalMetrics(
      [
        ["t1", "x"],
        ["x", "x2", "faq"],
        ["x", "y"],
      ],
      [["t1"], ["policy", "faq"], ["t3"]],
    );
    expect(m).toEqual({
      queries: 3,
      hit1: 1 / 3,
      hit3: 2 / 3,
      hit5: 2 / 3,
      mrr10: (1 + 1 / 3) / 3,
    });
  });
});

describe("lexicalQuery", () => {
  it("keeps only letters and digits joined by OR, so tsquery operators cannot be injected", () => {
    expect(lexicalQuery("Giữ ghế 10' phút? & !(drop) | ghế")).toBe("giữ | ghế | 10 | phút | drop");
    expect(lexicalQuery("?!&|")).toBeNull();
  });
});
