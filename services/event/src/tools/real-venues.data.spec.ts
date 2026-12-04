import { stableId } from "./import-venues";
import { realVenues } from "./real-venues.data";

describe("T-209 dữ liệu địa điểm", () => {
  it("không trùng QID, sức chứa hợp lệ, license ảnh mở", () => {
    const qids = realVenues.map((v) => v.qid);
    expect(new Set(qids).size).toBe(qids.length);
    expect(new Set(qids.map((q) => stableId("venue", q))).size).toBe(qids.length);
    for (const v of realVenues) {
      expect(v.capacity).toBeGreaterThanOrEqual(100);
      expect(v.summary?.length ?? 0).toBeLessThanOrEqual(600);
      if (v.image) expect(v.image.license).toMatch(/^(CC0|Public domain|CC BY)/);
    }
  });

  it("sinh ID ổn định dạng UUID v5", () => {
    expect(stableId("venue", "Q1")).toBe(stableId("venue", "Q1"));
    expect(stableId("venue", "Q1")).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });
});
