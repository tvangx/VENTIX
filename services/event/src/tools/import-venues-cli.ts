import "dotenv/config";
import { loadEnv } from "@ticketing/common";
import { z } from "zod";
import { PrismaService } from "../db/prisma.service";
import { importVenues } from "./import-venues";

async function main() {
  const env = loadEnv(z.object({ DATABASE_URL: z.string().url() }));
  const apply = process.argv.includes("--apply");
  const db = new PrismaService(env);
  try {
    const result = await importVenues(db, { dryRun: !apply });
    process.stdout.write(
      `${apply ? "Imported" : "Dry-run (thêm --apply để ghi)"}: ${result.venues} venues, ${result.events} events.\n`,
    );
  } finally {
    await db.$disconnect();
  }
}

main().catch(() => {
  process.stderr.write(
    "Venue import failed. Check the Event database connection and migrations.\n",
  );
  process.exitCode = 1;
});
