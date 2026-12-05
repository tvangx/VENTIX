import "dotenv/config";
import { loadEnv } from "@ticketing/common";
import { z } from "zod";
import { PrismaService } from "../db/prisma.service";
import { importSampleMerch } from "./import-sample-merch";

async function main() {
  const env = loadEnv(z.object({ DATABASE_URL: z.string().url() }));
  const apply = process.argv.includes("--apply");
  const db = new PrismaService(env);
  try {
    const result = await importSampleMerch(db, { dryRun: !apply });
    process.stdout.write(
      `${apply ? "Imported" : "Dry-run (thêm --apply để ghi)"}: ${result.products} products, ${result.skus} SKUs, ${result.skipped} skipped.\n`,
    );
  } finally {
    await db.$disconnect();
  }
}

main().catch(() => {
  process.stderr.write(
    "Merch import failed. Check the Merch database connection and migrations.\n",
  );
  process.exitCode = 1;
});
