import type { CatalogEvent, CatalogProduct } from "./catalog-client";
import { eventContent, isSynthetic, productContent, SYNTHETIC_MARKER } from "./item-content";

const event: CatalogEvent = {
  id: "0193b3a0-0000-7000-8000-000000000001",
  title: "Đêm nhạc   Indie",
  description: `${SYNTHETIC_MARKER}\nNghệ sĩ: Ca sĩ A (pop, indie)`,
  start_at: "2027-01-10T12:00:00.000Z",
  end_at: "2027-01-10T15:00:00.000Z",
  venue: { name: "Nhà hát Lớn Hà Nội", address: "1 Tràng Tiền, Hà Nội" },
  ticket_classes: [{ name: "VIP", price_vnd: 1_500_000 }],
};
const product: CatalogProduct = {
  id: "0193b3a0-0000-7000-8000-000000000002",
  name: "Áo thun tour",
  description: null,
  skus: [{ id: "0193b3a0-0000-7000-8000-000000000003", available: 5 }],
};

describe("item-content", () => {
  it("ghép nội dung sự kiện, bỏ dấu nhãn tổng hợp khỏi văn bản và nhận diện cờ synthetic", () => {
    const content = eventContent(event, [product]);
    expect(content).toBe(
      [
        "Đêm nhạc Indie",
        "Nghệ sĩ: Ca sĩ A (pop, indie)",
        "Nhà hát Lớn Hà Nội, 1 Tràng Tiền, Hà Nội",
        "VIP",
        "Áo thun tour",
      ].join("\n"),
    );
    expect(content).not.toContain(SYNTHETIC_MARKER);
    expect(isSynthetic(event.description)).toBe(true);
    expect(isSynthetic("Mô tả thật")).toBe(false);
    expect(productContent(product, event)).toBe("Áo thun tour\nĐêm nhạc Indie");
  });

  it("che PII trong mô tả của organizer trước khi lưu", () => {
    const content = eventContent(
      { ...event, description: "Liên hệ BTC: 0912 345 678 hoặc btc.demo@example.com" },
      [],
    );
    expect(content).not.toMatch(/0912|345 678|btc\.demo@example\.com/);
    expect(content).toContain("Nhà hát Lớn Hà Nội");
  });
});
