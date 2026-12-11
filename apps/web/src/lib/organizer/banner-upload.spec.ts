import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { mockServer } from "@/mocks/node";
import { assertWithinServerLimit, putFile } from "./banner-upload";
import { organizerErrorMessage } from "./errors";
import { seatMapImageUrl } from "./seat-map-image";
import { ImageTooLargeError, StorageUploadError } from "./storage-error";

beforeAll(() => mockServer.listen({ onUnhandledRequest: "error" }));
afterEach(() => mockServer.resetHandlers());
afterAll(() => mockServer.close());

const URL_PUT = "http://storage.test/event-banners/staging/abc";
const ticket = { method: "PUT", url: URL_PUT, headers: { "Content-Type": "image/png" } };
const file = new File([new Uint8Array(10)], "a.png", { type: "image/png" });

describe("putFile (bước PUT lên kho ảnh)", () => {
  it("thành công thì không ném lỗi", async () => {
    mockServer.use(http.put(URL_PUT, () => new HttpResponse(null, { status: 200 })));
    await expect(putFile(ticket, file)).resolves.toBeUndefined();
  });

  it("lỗi mạng của kho ảnh báo đúng chỗ hỏng, không phải 'không kết nối được máy chủ'", async () => {
    mockServer.use(http.put(URL_PUT, () => HttpResponse.error()));
    const error = await putFile(ticket, file).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StorageUploadError);
    expect(organizerErrorMessage(error)).toBe("Không tải được ảnh lên kho ảnh. Thử lại sau.");
  });

  it("403 (chữ ký hết hạn hoặc sai) cũng báo lỗi kho ảnh và giữ mã trạng thái", async () => {
    mockServer.use(http.put(URL_PUT, () => new HttpResponse(null, { status: 403 })));
    const error = await putFile(ticket, file).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StorageUploadError);
    expect((error as StorageUploadError).status).toBe(403);
    expect(organizerErrorMessage(error)).toContain("kho ảnh");
  });
});

describe("giới hạn dung lượng do server báo", () => {
  it("vượt max_bytes ở presign thì chặn trước khi PUT", () => {
    const big = new File([new Uint8Array(2048)], "b.png", { type: "image/png" });
    expect(() => assertWithinServerLimit({ max_bytes: 1024 }, big)).toThrow(ImageTooLargeError);
    expect(() => assertWithinServerLimit({ max_bytes: 4096 }, big)).not.toThrow();
    try {
      assertWithinServerLimit(
        { max_bytes: 1024 * 1024 },
        new File([new Uint8Array(1024 * 1024 + 1)], "c.png"),
      );
    } catch (error) {
      expect(organizerErrorMessage(error)).toContain("1 MB");
    }
  });
});

describe("seatMapImageUrl", () => {
  it("dùng URL server trả; không còn mặc định localhost:9000", () => {
    expect(seatMapImageUrl("public/x.webp", "https://cdn.test/public/x.webp")).toBe(
      "https://cdn.test/public/x.webp",
    );
    expect(seatMapImageUrl("public/x.webp")).not.toContain("localhost");
  });
});
