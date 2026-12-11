import { fetchCommonsImage, importBanners, redactSecrets } from "./import-banners";

const realFetch = global.fetch;
afterEach(() => {
  global.fetch = realFetch;
});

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

  it("thử lại khi 429 rồi thành công, tôn trọng Retry-After", async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(
        new Response("slow down", { status: 429, headers: { "retry-after": "2" } }),
      )
      .mockResolvedValueOnce(new Response("busy", { status: 503 }))
      .mockResolvedValueOnce(new Response(png, { status: 200 }));
    global.fetch = fetchMock as never;
    const waits: number[] = [];
    const body = await fetchCommonsImage("https://thumb.wikimedia.org/wikipedia/commons/a.jpg", {
      sleepFn: async (ms) => void waits.push(ms),
    });
    expect(body.equals(png)).toBe(true);
    expect(waits).toEqual([2000, 8000]);
    expect(String(fetchMock.mock.calls[0][0])).toContain("upload.wikimedia.org");
  });

  it("bỏ cuộc sau số lần thử tối đa và không thử lại với lỗi 404", async () => {
    global.fetch = jest.fn().mockResolvedValue(new Response("", { status: 429 })) as never;
    await expect(
      fetchCommonsImage("https://upload.wikimedia.org/a.jpg", {
        attempts: 3,
        sleepFn: async () => {},
      }),
    ).rejects.toThrow("HTTP 429");
    expect(global.fetch).toHaveBeenCalledTimes(3);

    global.fetch = jest.fn().mockResolvedValue(new Response("", { status: 404 })) as never;
    await expect(
      fetchCommonsImage("https://upload.wikimedia.org/a.jpg", { sleepFn: async () => {} }),
    ).rejects.toThrow("HTTP 404");
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });
});

describe("redactSecrets", () => {
  it("che mật khẩu trong URL kết nối và khóa MinIO, giữ nguyên phần chẩn đoán còn lại", () => {
    const text =
      "connect ECONNREFUSED postgresql://user:p%40ss@db:5432/event; key=AKIA123 secret=s3cr3t";
    const out = redactSecrets(text, ["s3cr3t", "AKIA123", undefined, ""]);
    expect(out).toBe(
      "connect ECONNREFUSED postgresql://user:***@db:5432/event; key=*** secret=***",
    );
  });
});
