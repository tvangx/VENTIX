import "dotenv/config";
import { loadEnv } from "@ticketing/common";
import { PrismaService } from "../db/prisma.service";
import { envSchema } from "../config/env.schema";
import { BannerStorage } from "../modules/banners/banner.storage";
import { fetchCommonsImage, importBanners } from "./import-banners";

async function main() {
  const env = loadEnv(envSchema);
  const apply = process.argv.includes("--apply");
  if (apply && !env.MINIO_ACCESS_KEY) throw new Error("storage");
  const db = new PrismaService(env);
  const storage = new BannerStorage(env);
  try {
    const result = await importBanners(db, {
      sink: storage,
      fetchImage: fetchCommonsImage,
      delayMs: 1500,
      dryRun: !apply,
    });
    process.stdout.write(
      `${apply ? "Imported" : "Dry-run (thêm --apply để ghi)"}: ${result.uploaded} banners, ${result.skipped} skipped, ${result.failed.length} failed.\n`,
    );
    for (const f of result.failed) process.stdout.write(`  ${f.qid}: ${f.reason}\n`);
    if (result.failed.length) process.exitCode = 2;
  } finally {
    await storage.onModuleDestroy();
    await db.$disconnect();
  }
}

main().catch(() => {
  process.stderr.write(
    "Banner import failed. Check the Event database, MinIO settings and network.\n",
  );
  process.exitCode = 1;
});
