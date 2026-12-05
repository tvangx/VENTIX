import { fetchCommonsImage, importBanners } from "./import-banners";

describe("T-209 import banner (không cần DB)", () => {
  it("chỉ cho tải từ upload.wikimedia.org qua HTTPS", async () => {
    await expect(fetchCommonsImage("http://upload.wikimedia.org/a.jpg")).rejects.toThrow();
    await expect(fetchCommonsImage("https://evil.example/a.jpg")).rejects.toThrow();
    await expect(
      fetchCommonsImage("https://upload.wikimedia.org.evil.example/a.jpg"),
    ).rejects.toThrow();
  });

  it("dry-run không tải ảnh và không ghi", async () => {
    const db = { event: { findUnique: jest.fn().mockResolvedValue({ bannerKey: null }) } };
    const sink = { putPublic: jest.fn(), remove: jest.fn() };
    const fetchImage = jest.fn();
    const result = await importBanners(db as never, { sink, fetchImage, dryRun: true });
    expect(result.uploaded).toBeGreaterThan(0);
    expect(fetchImage).not.toHaveBeenCalled();
    expect(sink.putPublic).not.toHaveBeenCalled();
  });
});
