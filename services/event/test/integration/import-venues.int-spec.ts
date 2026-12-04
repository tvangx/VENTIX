import { PrismaService } from "../../src/db/prisma.service";
import { importVenues } from "../../src/tools/import-venues";
import { testDatabase } from "../helpers/database";

describe("T-209 import địa điểm thật", () => {
  it("nạp địa điểm + sự kiện mẫu, chạy lại không đổi dữ liệu", async () => {
    const database = await testDatabase();
    const prisma = new PrismaService({ DATABASE_URL: database.url });
    try {
      await expect(importVenues(prisma, { dryRun: true })).resolves.toMatchObject({ venues: 24 });
      expect(await prisma.venue.count()).toBe(0);

      const first = await importVenues(prisma, { dryRun: false });
      expect(first).toEqual({ venues: 24, events: 24 });
      expect(await prisma.venue.count()).toBe(24);
      expect(await prisma.event.count({ where: { status: "PUBLISHED" } })).toBe(24);
      expect(await prisma.outboxEvent.count()).toBe(24);

      await expect(importVenues(prisma, { dryRun: false })).resolves.toEqual({
        venues: 24,
        events: 0,
      });
      expect(await prisma.outboxEvent.count()).toBe(24);
    } finally {
      await prisma.$disconnect();
      await database.close();
    }
  });
});
