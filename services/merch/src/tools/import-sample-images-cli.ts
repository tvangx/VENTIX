import "dotenv/config";
import { loadEnv } from "@ticketing/common";
import { envSchema } from "../config/env.schema";
import { PrismaService } from "../db/prisma.service";
import { ImageStorage } from "../modules/images/image.storage";
import { importSampleImages } from "./import-sample-images";

async function main() {
  const env = loadEnv(envSchema);
  const apply = process.argv.includes("--apply");
  const db = new PrismaService(env);
  const storage = new ImageStorage(env);
  try {
    const result = await importSampleImages(db, storage, { dryRun: !apply });
    process.stdout.write(
      `${apply ? "Attached" : "Dry-run (thêm --apply để ghi)"}: ${result.attached} images, ${result.skipped} skipped.\n`,
    );
  } finally {
    storage.onModuleDestroy();
    await db.$disconnect();
  }
}

main().catch(() => {
  // Không in lỗi gốc: có thể chứa chuỗi kết nối hoặc khóa MinIO.
  process.stderr.write(
    "Merch image import failed. Check the Merch database, MINIO_* settings and bucket.\n",
  );
  process.exitCode = 1;
});
