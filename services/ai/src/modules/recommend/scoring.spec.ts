import {
  computeNeighbors,
  cooccurrenceScores,
  hybridScore,
  isRecommendable,
  pickWithFallback,
  rankMerch,
  trendingScores,
} from "./scoring";

const NOW = new Date("2026-12-12T00:00:00Z");
const hoursAgo = (h: number): Date => new Date(NOW.getTime() - h * 3_600_000);

describe("hybrid scoring formula", () => {
  it("is α·content + β·cooccurrence + γ·popularity with the default weights", () => {
    expect(hybridScore(0.5, 1, 0.2)).toBeCloseTo(0.6 * 0.5 + 0.3 * 1 + 0.1 * 0.2, 10);
    expect(hybridScore(1, 1, 1, { alpha: 0, beta: 0, gamma: 1 })).toBe(1);
  });

  it("co-purchase is n_ab / sqrt(n_a * n_b), counted per distinct user", () => {
    const co = cooccurrenceScores([
      { userId: "u1", itemId: "a" },
      { userId: "u1", itemId: "b" },
      { userId: "u1", itemId: "b" }, // trùng: không đếm hai lần
      { userId: "u2", itemId: "a" },
    ]);
    expect(co.get("a")?.get("b")).toBeCloseTo(1 / Math.sqrt(2 * 1), 10);
    expect(co.get("b")?.get("a")).toBeCloseTo(1 / Math.sqrt(2), 10);
  });

  it("trending halves per half-life and ignores interactions outside the window", () => {
    const scores = trendingScores(
      [
        { itemId: "fresh", kind: "PURCHASE", createdAt: hoursAgo(0) },
        { itemId: "old", kind: "PURCHASE", createdAt: hoursAgo(72) },
        { itemId: "stale", kind: "PURCHASE", createdAt: hoursAgo(31 * 24) },
      ],
      NOW,
    );
    expect(scores.get("fresh")).toBeCloseTo(3, 10);
    expect(scores.get("old")).toBeCloseTo(1.5, 10);
    expect(scores.has("stale")).toBe(false);
  });

  it("neighbors combine content and co-purchase and skip pairs with no signal", () => {
    const items = [
      { id: "a", text: "Đêm nhạc bolero trữ tình", embedding: null },
      { id: "b", text: "Liveshow bolero trữ tình", embedding: null },
      { id: "c", text: "Giải chạy marathon", embedding: null },
    ];
    const co = cooccurrenceScores([
      { userId: "u1", itemId: "a" },
      { userId: "u1", itemId: "c" },
    ]);
    const rows = computeNeighbors(items, co, new Map());
    const ofA = rows.filter((r) => r.itemId === "a").map((r) => r.neighborId);
    expect(ofA).toContain("b"); // nội dung
    expect(ofA).toContain("c"); // chỉ đồng mua
    expect(rows.find((r) => r.itemId === "b" && r.neighborId === "c")).toBeUndefined();
    const ab = rows.find((r) => r.itemId === "a" && r.neighborId === "b")!;
    expect(ab.score).toBeCloseTo(0.6 * ab.contentScore, 10);
  });
});

describe("exclusion", () => {
  const base = { status: "ACTIVE", cancelled: false, startsAt: hoursAgo(-48), saleEndsAt: null };

  it("keeps an upcoming active event", () => {
    expect(isRecommendable(base, NOW)).toBe(true);
  });

  it.each([
    ["hidden", { ...base, status: "HIDDEN" }],
    ["cancelled", { ...base, cancelled: true }],
    ["already started", { ...base, startsAt: hoursAgo(1) }],
    ["sale closed", { ...base, saleEndsAt: hoursAgo(1) }],
  ])("drops a %s event", (_label, item) => {
    expect(isRecommendable(item, NOW)).toBe(false);
  });
});

describe("cold start fallback", () => {
  it("fills from neighbors, then category trending, then global, then upcoming, without duplicates", () => {
    const picked = pickWithFallback(
      [
        [],
        [{ id: "cat1", score: 2, source: "trending" }],
        [
          { id: "cat1", score: 2, source: "trending" },
          { id: "g1", score: 1, source: "trending" },
        ],
        [
          { id: "self", score: 0, source: "upcoming" },
          { id: "u1", score: 0, source: "upcoming" },
          { id: "u2", score: 0, source: "upcoming" },
        ],
      ],
      3,
      new Set(["self"]),
    );
    expect(picked.map((p) => p.id)).toEqual(["cat1", "g1", "u1"]);
  });
});

describe("merch ranking", () => {
  it("puts in-stock merch first, then by score", () => {
    const ranked = rankMerch([
      { id: "sold-out", available: 0, score: 1 },
      { id: "low", available: 3, score: 0.2 },
      { id: "high", available: 1, score: 0.9 },
    ]);
    expect(ranked.map((m) => m.id)).toEqual(["high", "low", "sold-out"]);
  });
});
