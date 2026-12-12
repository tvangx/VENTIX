import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { PrismaService } from "../db/prisma.service";
import { newPublicImageKeys } from "../modules/images/image-file";
import { processImage, type ProcessedImage } from "../modules/images/image-processing";
import { stableId } from "./import-sample-merch";
import { sampleMerchEvents } from "./sample-merch.data";

/** Đúng cho cả `src/tools` (test) và `dist/tools` (chạy thật). Nguồn ảnh: README trong thư mục này. */
const ASSETS_DIR = join(__dirname, "../../assets/sample-images");

/** Ảnh theo loại sản phẩm mẫu; mỗi sự kiện lấy một ảnh xoay vòng để cửa hàng không lặp một hình. */
export const sampleImages: Readonly<Record<string, readonly string[]>> = {
  TEE: ["tee-1.jpg", "tee-2.jpg", "tee-3.jpg"],
  POSTER: ["poster-1.jpg", "poster-2.jpg", "poster-3.jpg"],
  TOTE: ["tote-1.jpg", "tote-2.jpg"],
};

export interface ImageSink {
  putPublic(key: string, body: Buffer, contentType: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface SampleImageResult {
  attached: number;
  skipped: number;
}

/**
 * Gắn ảnh cho merch mẫu T-209 còn thiếu ảnh. Cập nhật có điều kiện `image_key IS NULL` nên chạy lại
 * an toàn và không ghi đè ảnh Organizer đã tải lên.
 */
export async function importSampleImages(
  db: PrismaService,
  sink: ImageSink,
  options: { dryRun: boolean },
): Promise<SampleImageResult> {
  const result: SampleImageResult = { attached: 0, skipped: 0 };
  const plan = sampleMerchEvents.flatMap((event, index) =>
    Object.entries(sampleImages).map(([template, files]) => ({
      id: stableId("product", `${event.qid}:${template}`),
      file: files[index % files.length],
    })),
  );
  const missing = new Set(
    (
      await db.product.findMany({
        where: { id: { in: plan.map(({ id }) => id) }, imageKey: null },
        select: { id: true },
      })
    ).map(({ id }) => id),
  );
  const processed = new Map<string, ProcessedImage>();
  for (const { id, file } of plan) {
    if (!missing.has(id)) {
      result.skipped++;
      continue;
    }
    if (options.dryRun) {
      result.attached++;
      continue;
    }
    const image =
      processed.get(file) ?? (await processImage(await readFile(join(ASSETS_DIR, file))));
    processed.set(file, image);
    const keys = newPublicImageKeys(id);
    let attached = false;
    try {
      await sink.putPublic(keys.image, image.image, "image/webp");
      await sink.putPublic(keys.thumbnail, image.thumbnail, "image/webp");
      const updated = await db.product.updateMany({
        where: { id, imageKey: null },
        data: { imageKey: keys.image, version: { increment: 1 } },
      });
      attached = updated.count === 1;
    } finally {
      // Ghi lỗi hoặc vừa có ảnh khác được gắn: không để lại object mồ côi.
      if (!attached) await Promise.all([sink.remove(keys.image), sink.remove(keys.thumbnail)]);
    }
    if (attached) result.attached++;
    else result.skipped++;
  }
  return result;
}
