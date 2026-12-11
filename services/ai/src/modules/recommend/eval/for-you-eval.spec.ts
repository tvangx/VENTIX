import { runForYouEval } from "./for-you-eval";
import type { EvalDataset } from "./types";

describe("runForYouEval", () => {
  it("counts a hit when the held-out item is the top co-purchase neighbor of the user's history", () => {
    // Giữ lại: u1 → b, u2 → e, u3 → b. Chỉ u2 có cả a và b trong train, nên với u1, u3 (lịch sử [a])
    // b là hàng xóm đồng mua duy nhất → hạng 1. u2 không còn hàng xóm mới: bù bằng item chưa ai mua
    // theo id (c, d, e) → e ở hạng 3.
    const dataset: EvalDataset = {
      name: "tiny",
      synthetic: true,
      seed: 1,
      items: ["a", "b", "c", "d", "e"].map((id) => ({ id, text: `sự kiện ${id}` })),
      interactions: [
        { userId: "u1", itemId: "a", ts: 1 },
        { userId: "u1", itemId: "b", ts: 2 },
        { userId: "u2", itemId: "a", ts: 1 },
        { userId: "u2", itemId: "b", ts: 2 },
        { userId: "u2", itemId: "e", ts: 3 },
        { userId: "u3", itemId: "a", ts: 1 },
        { userId: "u3", itemId: "b", ts: 2 },
      ],
    };
    const [result] = runForYouEval(dataset, [
      { label: "co-purchase only", weights: { alpha: 0, beta: 1, gamma: 0 } },
    ]);
    expect(result?.metrics.users).toBe(3);
    expect(result?.metrics.hr5).toBe(1);
    expect(result?.metrics.mrr10).toBeCloseTo((1 + 1 + 1 / 3) / 3);
    expect(result?.byHistoryLength[0]).toMatchObject({ bucket: "1–2", users: 3 });
    // a–b chỉ có 1 người mua chung (u2) < ngưỡng 3: xếp hạng vẫn nhờ đồng mua, nhưng lý do không
    // được nói "người mua a cũng mua b" mà lùi về mốc a (SIMILAR_TO).
    expect(result?.reasonShare.ALSO_BOUGHT).toBe(0);
    expect(result?.reasonShare.SIMILAR_TO).toBeGreaterThan(0);
  });
});
