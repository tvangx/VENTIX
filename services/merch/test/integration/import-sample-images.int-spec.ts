import sharp from "sharp";
import { PrismaService } from "../../src/db/prisma.service";
import { thumbnailKeyFor } from "../../src/modules/images/image-file";
import { importSampleImages } from "../../src/tools/import-sample-images";
import { importSampleMerch, stableId } from "../../src/tools/import-sample-merch";
import { sampleMerchEvents } from "../../src/tools/sample-merch.data";
import { testDatabase } from "../helpers/database";

describe("gắn ảnh cho merch mẫu", () => {
  it("gắn ảnh đúng loại, giữ ảnh đã có, dọn object khi kho lỗi, chạy lại không đổi", async () => {
    const database = await testDatabase();
    const db = new PrismaService({ DATABASE_URL: database.url });
    const objects = new Map<string, Buffer>();
    let failPut = false;
    const sink = {
      putPublic: async (key: string, body: Buffer) => {
        if (failPut && key.endsWith("_thumb.webp")) throw new Error("storage down");
        objects.set(key, body);
      },
      remove: async (key: string) => {
        objects.delete(key);
      },
    };
    const total = sampleMerchEvents.length * 3;
    try {
      await importSampleMerch(db, { dryRun: false });
      const ownId = stableId("product", `${sampleMerchEvents[0].qid}:TEE`);
      await db.product.update({ where: { id: ownId }, data: { imageKey: "public/own.webp" } });

      expect(await importSampleImages(db, sink, { dryRun: true })).toEqual({
        attached: total - 1,
        skipped: 1,
      });
      expect(objects.size).toBe(0);

      failPut = true;
      await expect(importSampleImages(db, sink, { dryRun: false })).rejects.toThrow("storage down");
      expect(objects.size).toBe(0);
      failPut = false;

      expect(await importSampleImages(db, sink, { dryRun: false })).toEqual({
        attached: total - 1,
        skipped: 1,
      });
      const products = await db.product.findMany();
      expect(products.find((p) => p.id === ownId)?.imageKey).toBe("public/own.webp");
      for (const product of products.filter((p) => p.id !== ownId)) {
        expect(product.version).toBe(1);
        expect(objects.has(product.imageKey!)).toBe(true);
        expect(objects.has(thumbnailKeyFor(product.imageKey)!)).toBe(true);
      }
      expect(objects.size).toBe((total - 1) * 2);
      const [first] = objects.values();
      expect((await sharp(first).metadata()).format).toBe("webp");

      expect(await importSampleImages(db, sink, { dryRun: false })).toEqual({
        attached: 0,
        skipped: total,
      });
    } finally {
      await db.$disconnect();
      await database.close();
    }
  });
});
