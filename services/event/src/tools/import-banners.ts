import type { PrismaService } from "../db/prisma.service";
import { newPublicBannerKeys, sniffContentType } from "../modules/banners/banner-file";
import { processBanner } from "../modules/banners/banner-image";
import { stableId } from "./import-venues";
import { realVenues } from "./real-venues.data";

const MAX_BYTES = 10 * 1024 * 1024;
const USER_AGENT = "ventix-data-import/0.1 (https://github.com/tvangx/VENTIX)";

export interface BannerSink {
  putPublic(key: string, body: Buffer, contentType: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export type ImageFetcher = (url: string) => Promise<Buffer>;

export interface BannerImportResult {
  uploaded: number;
  skipped: number;
  failed: { qid: string; reason: string; url: string }[];
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Tải ảnh Commons: chỉ HTTPS tới upload.wikimedia.org, giới hạn kích thước, timeout.
 * Wikimedia giới hạn tốc độ theo IP (429): thử lại với backoff, tôn trọng Retry-After.
 */
export async function fetchCommonsImage(
  url: string,
  options: { attempts?: number; sleepFn?: (ms: number) => Promise<void> } = {},
): Promise<Buffer> {
  const parsed = new URL(url);
  // thumb.wikimedia.org và upload.wikimedia.org phục vụ cùng đường dẫn.
  if (parsed.hostname === "thumb.wikimedia.org") parsed.hostname = "upload.wikimedia.org";
  if (parsed.protocol !== "https:" || parsed.hostname !== "upload.wikimedia.org") {
    throw new Error("host ảnh không được phép");
  }
  const attempts = options.attempts ?? 8;
  const wait = options.sleepFn ?? sleep;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const res = await fetch(parsed, {
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(30_000),
    });
    if (res.status === 429 || res.status >= 500) {
      if (attempt === attempts) throw new Error(`HTTP ${res.status}`);
      const retryAfter = Number(res.headers.get("retry-after"));
      await wait(
        Number.isFinite(retryAfter) && retryAfter > 0
          ? Math.min(retryAfter, 60) * 1000
          : Math.min(4000 * attempt, 30_000),
      );
      continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = Buffer.from(await res.arrayBuffer());
    if (body.length > MAX_BYTES) throw new Error("ảnh quá lớn");
    return body;
  }
  throw new Error("không tải được ảnh");
}

/**
 * Gắn banner cho sự kiện mẫu từ ảnh Commons license mở. Sự kiện đã PUBLISHED nên không đi qua
 * API organizer (khóa chỉnh sửa); cập nhật có điều kiện `banner_key IS NULL` nên chạy lại an toàn.
 * Lỗi từng ảnh không làm hỏng cả lô.
 */
export async function importBanners(
  db: PrismaService,
  deps: { sink: BannerSink; fetchImage: ImageFetcher; delayMs?: number; dryRun?: boolean },
): Promise<BannerImportResult> {
  const result: BannerImportResult = { uploaded: 0, skipped: 0, failed: [] };
  for (const venue of realVenues) {
    if (!venue.image) continue;
    const eventId = stableId("event", venue.qid);
    const event = await db.event.findUnique({
      where: { id: eventId },
      select: { bannerKey: true },
    });
    if (!event || event.bannerKey) {
      result.skipped++;
      continue;
    }
    if (deps.dryRun) {
      result.uploaded++;
      continue;
    }
    const keys = newPublicBannerKeys(eventId);
    try {
      const source = await deps.fetchImage(venue.image.url);
      if (!sniffContentType(source.subarray(0, 12))) throw new Error("không phải JPEG/PNG/WebP");
      const processed = await processBanner(source);
      await deps.sink.putPublic(keys.banner, processed.banner, "image/webp");
      await deps.sink.putPublic(keys.thumbnail, processed.thumbnail, "image/webp");
      const updated = await db.event.updateMany({
        where: { id: eventId, bannerKey: null },
        data: { bannerKey: keys.banner },
      });
      if (updated.count === 0) {
        await Promise.all([deps.sink.remove(keys.banner), deps.sink.remove(keys.thumbnail)]);
        result.skipped++;
      } else {
        result.uploaded++;
      }
    } catch (error) {
      await Promise.all([deps.sink.remove(keys.banner), deps.sink.remove(keys.thumbnail)]);
      result.failed.push({
        qid: venue.qid,
        url: venue.image.url,
        reason: error instanceof Error ? error.message.slice(0, 120) : "lỗi không rõ",
      });
    }
    if (deps.delayMs) await new Promise((resolve) => setTimeout(resolve, deps.delayMs));
  }
  return result;
}

/** Che mật khẩu trong URL kết nối (scheme://user:pass@host) và khóa MinIO nếu lỡ nằm trong message. */
export function redactSecrets(text: string, secrets: (string | undefined)[]): string {
  let out = text.replace(/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]*):[^\s@/]*@/gi, "$1:***@");
  for (const secret of secrets) {
    if (secret) out = out.split(secret).join("***");
  }
  return out;
}
