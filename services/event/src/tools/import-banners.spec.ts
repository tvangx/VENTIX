import { staticBannerKey } from "./import-banners";
import { venueBannerQids } from "./venue-banners.data";
import { realVenues } from "./real-venues.data";

describe("T-209 banner tĩnh", () => {
  it("khóa banner khớp regex của frontend", () => {
    expect(staticBannerKey("Q1150956")).toBe("seed/banners/q1150956.jpg");
    for (const qid of realVenues.map((v) => v.qid)) {
      expect(staticBannerKey(qid)).toMatch(/^seed\/banners\/[a-z0-9-]+\.jpg$/);
    }
  });

  it("danh sách ảnh chỉ chứa địa điểm có ảnh license mở", () => {
    const withImage = new Set(realVenues.filter((v) => v.image).map((v) => v.qid));
    for (const qid of venueBannerQids) expect(withImage.has(qid)).toBe(true);
  });
});
