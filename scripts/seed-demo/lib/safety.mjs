// Chốt an toàn dùng chung cho các script ghi dữ liệu demo: không chạy ở production, chỉ máy local.
import { env, fail, urls } from "./core.mjs";

export function assertLocalDev() {
  if (env.NODE_ENV === "production") fail("từ chối chạy khi NODE_ENV=production.");
  const hosts = [
    ...Object.values(urls),
    `http://${env.SEED_PG_HOST ?? "127.0.0.1"}`,
    env.SEED_MINIO_URL ?? "http://localhost:9000",
  ];
  for (const url of hosts) {
    const host = new URL(url).hostname;
    if (!["localhost", "127.0.0.1", "[::1]"].includes(host))
      fail(`chỉ chạy với dịch vụ trên máy local (nhận ${host}).`);
  }
}

export const demoDomain = () => (env.SEED_DEMO_EMAIL_DOMAIN ?? "ventix.local").toLowerCase();
