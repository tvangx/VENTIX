import { type NeighborEdge, rankForYou, reasonText } from "./for-you";
import type { Ranked } from "./scoring";

const edge = (
  itemId: string,
  neighborId: string,
  contentScore: number,
  cooccurScore: number,
  coBuyers = 3,
): NeighborEdge => ({
  itemId,
  neighborId,
  contentScore,
  cooccurScore,
  coBuyers,
  // DEFAULT_WEIGHTS 0,6/0,3/0,1 với popularity 0.
  score: 0.6 * contentScore + 0.3 * cooccurScore,
});
const trend = (id: string, score: number): Ranked => ({ id, score, source: "trending" });

describe("rankForYou", () => {
  it("ranks by the best score over history, explains with the largest component, excludes history", () => {
    const ranked = rankForYou(
      {
        history: [
          { id: "seen-a", categorySlug: "pop", purchased: false },
          { id: "bought-b", categorySlug: "rock", purchased: true },
        ],
        neighbors: [
          edge("seen-a", "x", 0.9, 0), // 0,54: nội dung trội
          edge("bought-b", "x", 0.1, 0.2), // 0,12: thấp hơn, không phải mốc của x
          edge("bought-b", "y", 0.1, 1), // 0,36: đồng mua trội, 3 người mua chung
          // 0,33: đồng mua trội nhưng chỉ 2 người mua chung → không nói "người mua…", lùi về content.
          edge("bought-b", "v", 0.1, 0.9, 2),
          edge("seen-a", "bought-b", 1, 1), // đã có trong lịch sử
          // 0,30 trong đó γ·popularity ≈ 0,21 > 0,6·0,1 và 0,3·0,1: độ phổ biến trội → TRENDING, không mốc.
          { itemId: "seen-a", neighborId: "w", contentScore: 0.1, cooccurScore: 0.1, score: 0.3 },
        ],
        trending: [trend("bought-b", 9), trend("z", 1)],
        upcoming: [],
        categoryOf: () => null,
      },
      10,
    );
    expect(ranked.map((r) => [r.id, r.reason.code, r.reason.anchorId])).toEqual([
      ["x", "SIMILAR_TO", "seen-a"],
      ["y", "ALSO_BOUGHT", "bought-b"],
      ["v", "SIMILAR_TO", "bought-b"],
      ["w", "TRENDING", undefined],
      ["z", "TRENDING", undefined],
    ]);
    expect(ranked[0]?.score).toBeCloseTo(0.54);
    expect(reasonText(ranked[0]!.reason, { title: "Đêm A", purchased: false })).toBe(
      "Vì bạn đã xem “Đêm A”",
    );
    expect(reasonText(ranked[1]!.reason, { title: "Đêm B", purchased: true })).toBe(
      "Người mua vé “Đêm B” cũng mua vé sự kiện này",
    );
  });

  it("cold start falls back to preferred category, then trending, then upcoming", () => {
    const category: Record<string, string> = { r1: "rock", p1: "pop", seen: "rock" };
    const ranked = rankForYou(
      {
        history: [{ id: "seen", categorySlug: "rock", purchased: true }],
        neighbors: [],
        trending: [trend("p1", 5), trend("r1", 2)],
        upcoming: [{ id: "u1", score: 0, source: "upcoming" }],
        categoryOf: (id) => category[id] ?? null,
      },
      3,
    );
    expect(ranked.map((r) => [r.id, r.reason.code])).toEqual([
      ["r1", "CATEGORY"],
      ["p1", "TRENDING"],
      ["u1", "UPCOMING"],
    ]);
    expect(reasonText(ranked[0]!.reason, undefined, "Rock")).toBe("Vì bạn quan tâm thể loại Rock");
  });
});
