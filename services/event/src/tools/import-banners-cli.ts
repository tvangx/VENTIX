import "dotenv/config";
import { loadEnv } from "@ticketing/common";
import { PrismaService } from "../db/prisma.service";
import { envSchema } from "../config/env.schema";
import { BannerStorage } from "../modules/banners/banner.storage";
import { fetchCommonsImage, importBanners, redactSecrets } from "./import-banners";

async function main() {
  const env = loadEnv(envSchema);
  const apply = process.argv.includes("--apply");
  if (apply && !env.MINIO_ACCESS_KEY) {
    throw new Error(
      "--apply cần MINIO_ACCESS_KEY/MINIO_SECRET_KEY/MINIO_ENDPOINT trong môi trường",
    );
  }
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
    for (const f of result.failed) process.stdout.write(`  ${f.qid}: ${f.reason} (${f.url})\n`);
    if (result.failed.length) process.exitCode = 2;
  } finally {
    await storage.onModuleDestroy();
    await db.$disconnect();
  }
}

main().catch((error: unknown) => {
  // Chỉ in tên lỗi + message; không in env/stack (có thể chứa chuỗi kết nối hoặc khóa MinIO).
  const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  process.stderr.write(
    `Banner import failed: ${redactSecrets(detail, [process.env.MINIO_SECRET_KEY, process.env.MINIO_ACCESS_KEY])}\nCheck the Event database, MinIO settings and network.\n`,
  );
  process.exitCode = 1;
});
