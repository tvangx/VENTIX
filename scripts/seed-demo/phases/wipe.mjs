// Xóa dữ liệu nghiệp vụ của 9 service + Redis + ảnh MinIO cũ. GIỮ: bảng migration, dữ liệu tham chiếu
// (roles, templates thông báo, cấu hình cổng giả) và phần AI (kho tri thức, lịch sử chat, eval, llm_usage).
import { info, q, requireFrom, env, tx } from "../lib/core.mjs";
import { BUCKETS, clearPrefix } from "../lib/storage.mjs";

const SERVICES = [
  "identity",
  "event",
  "booking",
  "payment",
  "ticket",
  "resale",
  "merch",
  "notification",
  "finance",
];
const KEEP = {
  identity: ["roles"],
  notification: ["templates"],
  payment: ["mock_gateway_settings"],
};
// ai_db: chỉ làm mới dữ liệu gợi ý (projection của catalog cũ); interactions/item_neighbors bị xóa theo CASCADE.
const AI_TABLES = ["items", "outbox_events"];

export async function wipe() {
  for (const service of SERVICES) {
    const keep = new Set(["_prisma_migrations", ...(KEEP[service] ?? [])]);
    const tables = (
      await q(
        service,
        "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY 1",
      )
    )
      .map((r) => r.table_name)
      .filter((t) => !keep.has(t));
    await tx(service, async (client) => {
      // Sổ cái/audit của finance là append-only (trigger chặn TRUNCATE): tắt trigger trong phiên superuser này.
      await client.query("SET LOCAL session_replication_role = replica");
      await client.query(
        `TRUNCATE ${tables.map((t) => `"${t}"`).join(", ")} RESTART IDENTITY CASCADE`,
      );
    });
    info(`${service}_db: xóa ${tables.length} bảng`);
  }
  // Dòng điều phối duy nhất do migration `refund_worker` tạo: thiếu nó thì không khoản hoàn tiền nào được xử lý.
  // Ghi lại (thay vì chỉ giữ bảng) để sửa luôn máy đã seed bằng bản cũ.
  await q(
    "payment",
    "INSERT INTO refund_dispatch (id) VALUES ('00000000-0000-4000-8000-000000000002') ON CONFLICT DO NOTHING",
  );
  await tx("ai", async (client) => {
    await client.query(`TRUNCATE ${AI_TABLES.join(", ")} CASCADE`);
  });
  info("ai_db: làm mới items/interactions/item_neighbors (giữ KB, chat, eval, llm_usage)");

  const Redis = requireFrom("services/booking")("ioredis");
  const redis = new Redis(env.SEED_REDIS_URL ?? "redis://127.0.0.1:6379", { lazyConnect: true });
  await redis.connect();
  await redis.flushall();
  await redis.quit();
  info("redis: FLUSHALL");

  let removed = 0;
  removed += await clearPrefix(BUCKETS.banners, "public/events/");
  removed += await clearPrefix(BUCKETS.banners, "staging/");
  removed += await clearPrefix(BUCKETS.merch, "public/products/");
  removed += await clearPrefix(BUCKETS.merch, "staging/");
  removed += await clearPrefix(BUCKETS.docs, "organizers/");
  info(`minio: xóa ${removed} ảnh/tài liệu cũ`);
}
