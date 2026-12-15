import "reflect-metadata";
import "dotenv/config";
import { loadEnv } from "@ticketing/common";
import Redis from "ioredis";
import { Pool } from "pg";
import { z } from "zod";
import { registerRehydrateCommand } from "../rehydrate/seat-rehydrate.service";
import {
  loadSoldSeats,
  STADIUM_EVENT_ID,
  seedStadiumSales,
  waitUntilReady,
} from "./seed-stadium-sales";

async function main() {
  const env = loadEnv(
    z.object({
      DATABASE_URL: z.string().url(),
      REDIS_URL: z.string().url(),
      NODE_ENV: z.string().default("development"),
    }),
  );
  if (env.NODE_ENV === "production")
    throw new Error("Stadium sales seed is disabled in production");
  const pool = new Pool({ connectionString: env.DATABASE_URL, max: 1, query_timeout: 60000 });
  const redis = new Redis(env.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 2 });
  try {
    // Event vừa seed thì booking cần vài giây nhận sự kiện Kafka và tải giá từng ghế.
    if (!(await waitUntilReady(pool, STADIUM_EVENT_ID, { timeoutMs: 120000, intervalMs: 2000 }))) {
      process.stdout.write(
        "Stadium sales seed skipped: booking chưa có sơ đồ của sự kiện sân bóng; chạy lại make seed sau.\n",
      );
      return;
    }
    const result = await seedStadiumSales(pool);
    process.stdout.write(
      result.status === "seeded"
        ? `Stadium sales seeded: ${result.seats} seats sold in ${result.orders} orders.\n`
        : `Stadium sales seed skipped (${result.reason}).\n`,
    );
    await redis.connect();
    const loaded = await loadSoldSeats(pool, registerRehydrateCommand(redis));
    process.stdout.write(`Stadium sold seats loaded into Redis: ${loaded} new.\n`);
  } finally {
    redis.disconnect();
    await pool.end();
  }
}

main().catch(() => {
  // Không in lỗi gốc: có thể chứa chuỗi kết nối.
  process.stderr.write("Stadium sales seed failed. Check the Booking database and migrations.\n");
  process.exitCode = 1;
});
