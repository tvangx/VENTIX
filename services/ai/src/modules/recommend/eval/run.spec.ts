import { runOfflineEval } from "./run";
import type { EvalDataset, EvalInteraction } from "./types";

const items = ["a", "b", "c", "d", "e", "f"].map((id, i) => ({
  id,
  text: i < 3 ? `nhạc pop ${id}` : `cải lương ${id}`,
}));
const histories: Record<string, string[]> = {
  u1: ["a", "b", "c", "d"],
  u2: ["a", "c", "b", "e"],
  u3: ["d", "e", "f", "a"],
  u4: ["e", "d", "a", "f"],
  u5: ["b", "a", "d", "c"],
};
const toInteractions = (h: Record<string, string[]>): EvalInteraction[] =>
  Object.entries(h).flatMap(([userId, list]) =>
    list.map((itemId, i) => ({ userId, itemId, ts: i })),
  );

describe("runOfflineEval", () => {
  it("never uses the held-out test item to choose alpha/beta/gamma", () => {
    const base: EvalDataset = {
      name: "toy",
      synthetic: true,
      seed: 1,
      items,
      interactions: toInteractions(histories),
    };
    // Đổi item test (mục cuối) của mọi người dùng sang item khác chưa có trong lịch sử.
    const swapped = Object.fromEntries(
      Object.entries(histories).map(([userId, list]) => {
        const unused = items.map((x) => x.id).find((id) => !list.includes(id)) as string;
        return [userId, [...list.slice(0, -1), unused]];
      }),
    );
    const a = runOfflineEval(base, 42);
    const b = runOfflineEval({ ...base, interactions: toInteractions(swapped) }, 42);
    expect(b.grid).toEqual(a.grid);
    expect(b.test).not.toEqual(a.test);
  });
});
