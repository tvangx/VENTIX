import "dotenv/config";
import { loadEnv } from "@ticketing/common";
import { z } from "zod";
import { PrismaService } from "../db/prisma.service";
import { importBanners } from "./import-banners";
import { venueBannerQids } from "./venue-banners.data";

async function main() {
  const env = loadEnv(z.object({ DATABASE_URL: z.string().url() }));
  const apply = process.argv.includes("--apply");
  if (venueBannerQids.length === 0) {
    process.stdout.write(
      "Chưa có ảnh: chạy scripts/fetch-banner-images.mjs rồi commit ảnh trước.\n",
    );
    return;
  }
  const db = new PrismaService(env);
  try {
    const result = await importBanners(db, { dryRun: !apply });
    process.stdout.write(
      `${apply ? "Updated" : "Dry-run (thêm --apply để ghi)"}: ${result.updated} banners, ${result.skipped} skipped.\n`,
    );
  } finally {
    await db.$disconnect();
  }
}

main().catch(() => {
  process.stderr.write(
    "Banner import failed. Check the Event database connection and migrations.\n",
  );
  process.exitCode = 1;
});
