import { PrismaService } from "../../src/db/prisma.service";
import { importBanners, staticBannerKey } from "../../src/tools/import-banners";
import { importVenues } from "../../src/tools/import-venues";
import { realVenues } from "../../src/tools/real-venues.data";
import { testDatabase } from "../helpers/database";

const qids = realVenues
  .filter((v) => v.image)
  .slice(0, 3)
  .map((v) => v.qid);

describe("T-209 import banner tĩnh", () => {
  it("gắn banner một lần, dry-run không ghi, chạy lại không ghi đè", async () => {
    const database = await testDatabase();
    const prisma = new PrismaService({ DATABASE_URL: database.url });
    try {
      await importVenues(prisma, { dryRun: false });
      await expect(importBanners(prisma, { dryRun: true, qids })).resolves.toEqual({
        updated: 3,
        skipped: 0,
      });
      expect(await prisma.event.count({ where: { bannerKey: { not: null } } })).toBe(0);

      await expect(importBanners(prisma, { dryRun: false, qids })).resolves.toEqual({
        updated: 3,
        skipped: 0,
      });
      const keys = await prisma.event.findMany({
        where: { bannerKey: { not: null } },
        select: { bannerKey: true },
      });
      expect(keys.map((k) => k.bannerKey).sort()).toEqual(qids.map(staticBannerKey).sort());

      await expect(importBanners(prisma, { dryRun: false, qids })).resolves.toEqual({
        updated: 0,
        skipped: 3,
      });
      await expect(importBanners(prisma, { dryRun: false, qids: ["Q999999999"] })).resolves.toEqual(
        { updated: 0, skipped: 1 },
      );
    } finally {
      await prisma.$disconnect();
      await database.close();
    }
  });
});
