import sharp from "sharp";
import { PrismaService } from "../../src/db/prisma.service";
import { importBanners, type BannerSink } from "../../src/tools/import-banners";
import { importVenues } from "../../src/tools/import-venues";
import { realVenues } from "../../src/tools/real-venues.data";
import { testDatabase } from "../helpers/database";

const withImage = realVenues.filter((v) => v.image).length;

describe("T-209 import banner", () => {
  it("gắn banner một lần, bỏ qua lỗi từng ảnh, chạy lại không ghi đè", async () => {
    const database = await testDatabase();
    const prisma = new PrismaService({ DATABASE_URL: database.url });
    const png = await sharp({ create: { width: 64, height: 32, channels: 3, background: "#345" } })
      .png()
      .toBuffer();
    const stored = new Map<string, Buffer>();
    const sink: BannerSink = {
      putPublic: async (key, body) => void stored.set(key, body),
      remove: async (key) => void stored.delete(key),
    };
    let calls = 0;
    const fetchImage = async () => {
      calls++;
      if (calls === 1) throw new Error("HTTP 429");
      if (calls === 2) return Buffer.from("not an image at all");
      return png;
    };
    try {
      await importVenues(prisma, { dryRun: false });
      const first = await importBanners(prisma, { sink, fetchImage });
      expect(first.failed).toHaveLength(2);
      expect(first.uploaded).toBe(withImage - 2);
      expect(await prisma.event.count({ where: { bannerKey: { not: null } } })).toBe(withImage - 2);
      expect(stored.size).toBe((withImage - 2) * 2);

      const second = await importBanners(prisma, { sink, fetchImage: async () => png });
      expect(second.uploaded).toBe(2);
      expect(await prisma.event.count({ where: { bannerKey: { not: null } } })).toBe(withImage);
      const keys = (await prisma.event.findMany({ select: { bannerKey: true } })).map(
        (e) => e.bannerKey,
      );
      const third = await importBanners(prisma, { sink, fetchImage: async () => png });
      expect(third.uploaded).toBe(0);
      expect(
        (await prisma.event.findMany({ select: { bannerKey: true } })).map((e) => e.bannerKey),
      ).toEqual(keys);
    } finally {
      await prisma.$disconnect();
      await database.close();
    }
  });
});
