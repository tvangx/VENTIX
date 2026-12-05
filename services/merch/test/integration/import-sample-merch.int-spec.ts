import { PrismaService } from "../../src/db/prisma.service";
import { importSampleMerch } from "../../src/tools/import-sample-merch";
import { sampleMerchEvents } from "../../src/tools/sample-merch.data";
import { testDatabase } from "../helpers/database";

describe("T-209 import merch mẫu", () => {
  it("nạp sản phẩm, SKU, tồn kho và sổ kho; dry-run không ghi; chạy lại không đổi", async () => {
    const database = await testDatabase();
    const prisma = new PrismaService({ DATABASE_URL: database.url });
    const events = sampleMerchEvents.length;
    try {
      await expect(importSampleMerch(prisma, { dryRun: true })).resolves.toEqual({
        products: events * 3,
        skus: events * 6,
        skipped: 0,
      });
      expect(await prisma.product.count()).toBe(0);

      await expect(importSampleMerch(prisma, { dryRun: false })).resolves.toEqual({
        products: events * 3,
        skus: events * 6,
        skipped: 0,
      });
      expect(await prisma.product.count({ where: { status: "ACTIVE" } })).toBe(events * 3);
      expect(await prisma.sku.count()).toBe(events * 6);
      expect(await prisma.inventory.count()).toBe(events * 6);
      expect(await prisma.stockMovement.count({ where: { reason: "INITIAL" } })).toBe(events * 6);
      const tee = await prisma.sku.findFirstOrThrow({
        where: { skuCode: "T209-Q1150956-TEE-XL" },
        include: { inventory: true, product: true },
      });
      expect(tee.priceVnd).toBe(250000n);
      expect(tee.inventory).toMatchObject({ onHand: 40, reserved: 0 });
      expect(tee.product.name).toBe("Áo thun Sân vận động quốc gia Mỹ Đình");
      expect(tee.product.description).toContain("không phải hàng thật");

      const stockBefore = await prisma.inventory.aggregate({ _sum: { onHand: true } });
      await expect(importSampleMerch(prisma, { dryRun: false })).resolves.toEqual({
        products: 0,
        skus: 0,
        skipped: events * 3,
      });
      expect(await prisma.sku.count()).toBe(events * 6);
      expect(await prisma.stockMovement.count()).toBe(events * 6);
      expect((await prisma.inventory.aggregate({ _sum: { onHand: true } }))._sum.onHand).toBe(
        stockBefore._sum.onHand,
      );
    } finally {
      await prisma.$disconnect();
      await database.close();
    }
  });
});
