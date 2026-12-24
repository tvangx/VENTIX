#!/usr/bin/env node
// Áp cổng soát vé demo lên môi trường ĐÃ seed, không xóa gì (CHỈ DEV/DEMO LOCAL):
//
//   node scripts/seed-demo/fix-gates.mjs      # hoặc: make seed-demo-gates
//
// Thêm cổng và phân công còn thiếu, cài trigger gán cổng cho vé mới, gán cổng cho vé chưa có cổng.
// Đọc từ .env (tùy chọn): SEED_DEMO_EMAIL_DOMAIN (phải giống lúc seed), ADMIN_EMAIL. Không cần mật khẩu.
import { closeDbs, env, info, warn } from "./lib/core.mjs";
import { demoScanHint, ensureDemoGates } from "./lib/demo-gates.mjs";
import { assertLocalDev, demoDomain } from "./lib/safety.mjs";
import { buildPlan } from "./plan.mjs";

async function main() {
  assertLocalDev();
  const domain = demoDomain();
  const adminEmail = (env.ADMIN_EMAIL ?? `admin@${domain}`).trim().toLowerCase();
  const plan = buildPlan({ now: Date.now(), domain, adminEmail });
  const added = await ensureDemoGates(plan);
  if (!added.events) {
    warn("ticket_db chưa có sự kiện nào của bộ demo: chạy `make seed-demo` trước.");
    process.exitCode = 1;
    return;
  }
  info(
    `${added.events} sự kiện · thêm ${added.gates} cổng, ${added.assignments} phân công · gán cổng cho ${added.tickets} vé`,
  );
  const hint = await demoScanHint(plan);
  if (hint) info(hint);
}

main()
  .catch((error) => {
    console.error(`\nfix-gates: lỗi — ${error instanceof Error ? error.stack : error}`);
    process.exitCode = 1;
  })
  .finally(() => closeDbs());
