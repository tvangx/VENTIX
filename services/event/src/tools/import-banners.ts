import type { PrismaService } from "../db/prisma.service";
import { stableId } from "./import-venues";
import { venueBannerQids } from "./venue-banners.data";

export interface BannerImportResult {
  updated: number;
  skipped: number;
}

/** Khóa banner tĩnh: khớp regex của frontend (`seed/banners/<a-z0-9->.jpg`). */
export function staticBannerKey(qid: string): string {
  return `seed/banners/${qid.toLowerCase()}.jpg`;
}

/**
 * Gắn banner tĩnh cho sự kiện mẫu. Ảnh nằm trong `apps/web/public/seed/banners` (đóng gói cùng web),
 * nên không cần MinIO hay mạng. Cập nhật có điều kiện `banner_key IS NULL` để chạy lại an toàn;
 * sự kiện chưa tồn tại thì bỏ qua.
 */
export async function importBanners(
  db: PrismaService,
  options: { dryRun: boolean; qids?: readonly string[] } = { dryRun: true },
): Promise<BannerImportResult> {
  const result: BannerImportResult = { updated: 0, skipped: 0 };
  for (const qid of options.qids ?? venueBannerQids) {
    const eventId = stableId("event", qid);
    if (options.dryRun) {
      const event = await db.event.findUnique({
        where: { id: eventId },
        select: { bannerKey: true },
      });
      if (event && !event.bannerKey) result.updated++;
      else result.skipped++;
      continue;
    }
    const { count } = await db.event.updateMany({
      where: { id: eventId, bannerKey: null },
      data: { bannerKey: staticBannerKey(qid) },
    });
    if (count) result.updated++;
    else result.skipped++;
  }
  return result;
}
