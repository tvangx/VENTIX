#!/usr/bin/env node
// Seed bộ dữ liệu demo đầy đủ cho VENTIX (CHỈ DEV/DEMO LOCAL). Xem scripts/seed-demo/README.md.
//
//   node scripts/seed-demo/index.mjs --yes      # XÓA dữ liệu nghiệp vụ cũ rồi seed lại (giữ KB/chat AI)
//
// Đọc từ .env: ADMIN_EMAIL, ADMIN_PASSWORD, SEED_DEMO_PASSWORD (hoặc SEED_ROLES_PASSWORD, >= 12 ký tự),
// tùy chọn SEED_DEMO_EMAIL_DOMAIN (mặc định ventix.local). Không in mật khẩu.
import { closeDbs, env, fail, http, info, step, urls } from "./lib/core.mjs";
import { buildPlan } from "./plan.mjs";
import { wipe } from "./phases/wipe.mjs";
import { seedIdentity } from "./phases/identity.mjs";
import { seedCatalog, seedMerch } from "./phases/catalog.mjs";
import {
  seedCancellation,
  seedOrders,
  ticketCount,
  waitForCatalogProjections,
} from "./phases/orders.mjs";
import { seedOperations } from "./phases/operations.mjs";
import { seedFinance } from "./phases/finance.mjs";
import { seedResale } from "./phases/resale.mjs";
import {
  backdate,
  finalizeNotifications,
  restartBooking,
  seedAiInteractions,
} from "./phases/finalize.mjs";

const args = new Set(process.argv.slice(2));

function preflight() {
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
  if (!args.has("--yes"))
    fail(
      "script XÓA toàn bộ dữ liệu nghiệp vụ (giữ KB/chat AI) rồi seed lại. Chạy lại với --yes để xác nhận.",
    );
  const password = env.SEED_DEMO_PASSWORD ?? env.SEED_ROLES_PASSWORD;
  if (!password || password.length < 12)
    fail(
      "đặt SEED_DEMO_PASSWORD (hoặc SEED_ROLES_PASSWORD) >= 12 ký tự trong .env cho các tài khoản demo.",
    );
  if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD) fail("thiếu ADMIN_EMAIL/ADMIN_PASSWORD trong .env.");
  return {
    password,
    adminPassword: env.ADMIN_PASSWORD,
    adminEmail: env.ADMIN_EMAIL.trim().toLowerCase(),
    domain: (env.SEED_DEMO_EMAIL_DOMAIN ?? "ventix.local").toLowerCase(),
  };
}

async function checkServices() {
  for (const service of ["identity", "event", "ticket", "resale", "finance"]) {
    const res = await http(service, "GET", "/health/ready").catch(() => ({ status: 0 }));
    if (res.status !== 200)
      fail(
        `${service} chưa sẵn sàng (${urls[service]}/health/ready → ${res.status}). Chạy \`make up\` rồi thử lại.`,
      );
  }
}

async function main() {
  const config = preflight();
  const started = Date.now();
  await checkServices();
  const plan = buildPlan({ now: Date.now(), domain: config.domain, adminEmail: config.adminEmail });

  step("Xóa dữ liệu cũ (giữ phần AI: kho tri thức, lịch sử chat, eval)");
  await wipe();
  step("Người dùng, vai trò, hồ sơ ban tổ chức");
  await seedIdentity(plan, config);
  step("Địa điểm, sự kiện, hạng vé, sơ đồ ghế, banner");
  await seedCatalog(plan);
  step("Merch: danh mục, sản phẩm, SKU, tồn kho, ảnh");
  await seedMerch(plan);
  step("Chờ các service nhận sự kiện (booking, finance, ticket, resale, payment)");
  await waitForCatalogProjections(plan);
  step("Đơn hàng + thanh toán VNPay lịch sử → phát vé, ghi doanh thu, thông báo");
  await seedOrders(plan);
  step("Sự kiện bị hủy: hoàn tiền toàn bộ");
  await seedCancellation(plan);
  step("Cổng soát vé, nhân viên, check-in, nhận merch");
  await seedOperations(plan);
  step("Tài chính: tài khoản ngân hàng, đối soát VNPay, quyết toán");
  await seedFinance(plan, config);
  step("Sàn bán lại: niêm yết, mua, chuyển quyền, escrow, payout người bán");
  await seedResale(plan, config);
  step("Gợi ý AI: lượt xem/click, tính lại hàng xóm");
  await seedAiInteractions(plan);
  step("Thông báo: email lịch sử, liên hệ");
  await finalizeNotifications(plan);
  step("Đưa thời điểm bản ghi phái sinh về đúng lịch sử");
  await backdate(plan);
  step("Nạp lại trạng thái ghế vào Redis");
  restartBooking();

  const confirmed = plan.orders.filter((o) => o.status === "CONFIRMED");
  const gross = confirmed.reduce((a, o) => a + o.total, 0);
  console.log(`\nXong sau ${Math.round((Date.now() - started) / 1000)} giây.`);
  info(
    `${plan.users.length} người dùng · ${plan.organizers.length} ban tổ chức · ${plan.events.length} sự kiện · ${plan.products.length} sản phẩm merch`,
  );
  info(
    `${confirmed.length} đơn thành công · ${ticketCount(confirmed)} vé · doanh số ${gross.toLocaleString("vi-VN")}đ`,
  );
  console.log(
    "\nTài khoản demo (mật khẩu = SEED_DEMO_PASSWORD/SEED_ROLES_PASSWORD; ADMIN dùng ADMIN_PASSWORD):",
  );
  info(`ADMIN       ${plan.admin.email}`);
  info(`ORGANIZER   ${plan.demo.organizer.email}  (Công ty TNHH Giải trí Sóng Âm)`);
  info(`STAFF       ${plan.demo.staff.email}  (soát vé cho Sóng Âm)`);
  info(
    `BUYER       ${plan.demo.buyer.email}  (vé đã dùng, vé sắp diễn ra, vé được hoàn tiền, resale)`,
  );
  info(`ORG CHỜ DUYỆT ${plan.demo.pending.email}`);
  const others = plan.organizers
    .filter((o) => o.ownerId !== plan.demo.organizer.id && o.ownerId !== plan.demo.pending.id)
    .map((o) => `${plan.users.find((u) => u.id === o.ownerId).email} (${o.status})`);
  info(`Chủ các ban tổ chức khác: ${others.join(", ")}`);
}

main()
  .catch((error) => {
    console.error(`\nseed-demo: lỗi — ${error instanceof Error ? error.stack : error}`);
    process.exitCode = 1;
  })
  .finally(() => closeDbs());
