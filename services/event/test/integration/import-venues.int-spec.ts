import { PrismaService } from "../../src/db/prisma.service";
import { realVenues } from "../../src/tools/real-venues.data";
import { importVenues } from "../../src/tools/import-venues";
import { testDatabase } from "../helpers/database";

const N = realVenues.length;

describe("T-209 import địa điểm thật", () => {
  it("nạp địa điểm + sự kiện mẫu, chạy lại không đổi dữ liệu", async () => {
    const database = await testDatabase();
    const prisma = new PrismaService({ DATABASE_URL: database.url });
    try {
      await expect(importVenues(prisma, { dryRun: true })).resolves.toMatchObject({ venues: N });
      expect(await prisma.venue.count()).toBe(0);

      const first = await importVenues(prisma, { dryRun: false });
      expect(first).toEqual({ venues: N, events: N });
      expect(await prisma.venue.count()).toBe(N);
      expect(await prisma.event.count({ where: { status: "PUBLISHED" } })).toBe(N);
      expect(await prisma.outboxEvent.count()).toBe(N);

      await expect(importVenues(prisma, { dryRun: false })).resolves.toEqual({
        venues: N,
        events: 0,
      });
      expect(await prisma.outboxEvent.count()).toBe(N);
    } finally {
      await prisma.$disconnect();
      await database.close();
    }
  });
});
