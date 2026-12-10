import { buildPairComponents, recommendAll } from "./methods";

describe("Content baseline", () => {
  it("ignores co-purchase-only neighbours and falls back to Popularity", () => {
    const items = [
      { id: "a", text: "alpha" },
      { id: "b", text: "beta" },
      { id: "p", text: "gamma" },
    ];
    const train = [
      { userId: "u1", itemId: "a", ts: 1 },
      { userId: "u1", itemId: "b", ts: 2 },
      { userId: "u2", itemId: "a", ts: 3 },
      { userId: "u2", itemId: "b", ts: 4 },
      ...["u3", "u4", "u5"].map((userId, i) => ({ userId, itemId: "p", ts: 10 + i })),
    ];
    const components = buildPairComponents(items, train);
    const histories = new Map([["x", ["a"]]]);
    expect(recommendAll("Content", components, histories, ["x"], 1).get("x")).toEqual(["p"]);
    // Hybrid thì đồng mua là tín hiệu thật: b đứng đầu.
    expect(recommendAll("Hybrid", components, histories, ["x"], 1).get("x")).toEqual(["b"]);
  });
});
