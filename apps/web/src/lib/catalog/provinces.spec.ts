import { describe, expect, it } from "vitest";
import { PROVINCES, provinceOf } from "./provinces";

const of = (venue_address: string | null, venue_name = "") =>
  provinceOf({ venue_address, venue_name })?.name ?? null;

describe("provinceOf", () => {
  it("có đủ 34 tỉnh, thành phố, không trùng slug", () => {
    expect(PROVINCES).toHaveLength(34);
    expect(new Set(PROVINCES.map((p) => p.slug)).size).toBe(34);
  });

  it("tên tỉnh, thành phố cũ quy về tỉnh mới", () => {
    expect(of("Thủ Dầu Một")).toBe("TP. Hồ Chí Minh");
    expect(of("Vũng Tàu")).toBe("TP. Hồ Chí Minh");
    expect(of("Biên Hòa")).toBe("Đồng Nai");
    expect(of("Quy Nhơn")).toBe("Gia Lai");
    expect(of("Nam Định")).toBe("Ninh Bình");
    expect(of("Bình Thuận")).toBe("Lâm Đồng");
    expect(of("Tân An")).toBe("Tây Ninh");
    expect(of("Rạch Giá")).toBe("An Giang");
  });

  it("lấy tên nằm cuối địa chỉ, trùng điểm cuối thì lấy tên dài hơn", () => {
    expect(of("11 Ngô Thì Nhậm, Hai Bà Trưng, Hà Nội")).toBe("Hà Nội");
    expect(of("448 Hoàng Văn Thụ, Phường 4, Tân Bình, Thành phố Hồ Chí Minh")).toBe(
      "TP. Hồ Chí Minh",
    );
    expect(of("Vĩnh Long")).toBe("Vĩnh Long");
    expect(of("1 Lê Lợi, phường Vĩnh Ninh, thành phố Huế, Việt Nam, Vĩnh Ninh")).toBe("Huế");
    expect(of("Vinh")).toBe("Nghệ An");
  });

  it("địa chỉ chỉ ghi quốc gia thì đọc tên địa điểm; không đoán được thì trả null", () => {
    expect(of("Việt Nam", "Nhà hát Hòa Bình")).toBe("TP. Hồ Chí Minh");
    expect(of("Việt Nam", "Sân vận động Tam Kỳ")).toBe("Đà Nẵng");
    expect(of("Việt Nam", "Nhà văn hóa")).toBeNull();
    expect(of(null, "")).toBeNull();
  });
});

describe("byPriceDesc", () => {
  it("giá cao trước, chưa có giá xuống cuối, cùng giá thì diễn ra trước đứng trước", async () => {
    const { byPriceDesc } = await import("./queries");
    const card = (id: string, price: number | null, start: string) => ({
      id,
      min_ticket_price_vnd: price,
      start_at: start,
    });
    const sorted = byPriceDesc([
      card("a", 300_000, "2026-12-02"),
      card("b", null, "2026-12-01"),
      card("c", 900_000, "2026-12-03"),
      card("d", 300_000, "2026-12-01"),
    ]);
    expect(sorted.map((c) => c.id)).toEqual(["c", "d", "a", "b"]);
  });
});
