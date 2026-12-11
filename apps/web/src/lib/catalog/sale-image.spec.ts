import { afterEach, describe, expect, it, vi } from "vitest";
import { bannerSrc, isSafeImageUrl, thumbnailSrc } from "./sale";

afterEach(() => vi.unstubAllGlobals());

describe("isSafeImageUrl", () => {
  it("cho phép https, đường dẫn cùng origin và loopback", () => {
    expect(isSafeImageUrl("https://cdn.example/a.webp")).toBe(true);
    expect(isSafeImageUrl("/assets/a.webp")).toBe(true);
    expect(isSafeImageUrl("http://localhost:9000/b/a.webp")).toBe(true);
    expect(isSafeImageUrl("http://127.0.0.1:9000/b/a.webp")).toBe(true);
  });

  it("chặn scheme nguy hiểm, protocol-relative và http tới host lạ", () => {
    expect(isSafeImageUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeImageUrl("data:image/svg+xml;base64,AAAA")).toBe(false);
    expect(isSafeImageUrl("//evil.example/a.webp")).toBe(false);
    expect(isSafeImageUrl("http://evil.example/a.webp")).toBe(false);
    expect(isSafeImageUrl("http://localhost.evil.example/a.webp")).toBe(false);
    expect(isSafeImageUrl("không phải url")).toBe(false);
  });

  it("cho phép http cùng hostname với trang đang mở (chạy dev qua IP LAN)", () => {
    vi.stubGlobal("window", { location: { hostname: "192.168.1.20" } });
    expect(isSafeImageUrl("http://192.168.1.20:9000/event-banners/a.webp")).toBe(true);
    expect(isSafeImageUrl("http://192.168.1.99:9000/event-banners/a.webp")).toBe(false);
  });
});

describe("thumbnailSrc", () => {
  const base = { banner_key: null, banner_url: "https://cdn.example/banner.webp" };

  it("ưu tiên thumbnail, thiếu thì dùng banner", () => {
    expect(thumbnailSrc({ ...base, thumbnail_url: "https://cdn.example/thumb.webp" })).toBe(
      "https://cdn.example/thumb.webp",
    );
    expect(thumbnailSrc({ ...base, thumbnail_url: null })).toBe("https://cdn.example/banner.webp");
    expect(thumbnailSrc({ ...base })).toBe(bannerSrc(null, base.banner_url));
  });

  it("thumbnail không an toàn thì rơi về banner", () => {
    expect(thumbnailSrc({ ...base, thumbnail_url: "javascript:alert(1)" })).toBe(
      "https://cdn.example/banner.webp",
    );
  });
});
