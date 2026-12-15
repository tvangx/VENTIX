// Tài chính qua API thật của finance (mã hóa số tài khoản, sổ cái kép, audit):
// tài khoản sàn, tài khoản nhận tiền của ban tổ chức, đối soát tiền về từ VNPay theo tháng,
// quyết toán (payout) cho sự kiện đã kết thúc ở nhiều trạng thái.
import { randomUUID } from "node:crypto";
import {
  DAY,
  createRandom,
  expectStatus,
  http,
  info,
  login,
  q,
  tenantToken,
  warn,
} from "../lib/core.mjs";
import { BANKS, BRANCHES } from "../data/people.mjs";

const asciiUpper = (text) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .replace(/[^A-Za-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase()
    .slice(0, 120);

export async function seedFinance(plan, { password, adminPassword }) {
  const rnd = createRandom(777);
  const admin = await login(plan.admin.email, adminPassword);
  const call = (method, route, token, body) =>
    http("finance", method, `/v1${route}`, { token, body, key: randomUUID() });

  // 1) Tài khoản sàn nhận tiền từ cổng thanh toán.
  expectStatus(
    await call("PUT", "/admin/finance/platform-account", admin.token, {
      bank_code: "VCB",
      bank_name: "Ngân hàng TMCP Ngoại thương Việt Nam (Vietcombank)",
      branch_name: "Chi nhánh Hồ Chí Minh",
      account_holder_name: "CONG TY CO PHAN CONG NGHE VENTIX",
      account_number: "1029384756",
      gateway_provider: "VNPAY",
      gateway_merchant_label: "VENTIX - VNPAY Merchant",
      note: "Tài khoản chuyên thu tiền bán vé qua cổng VNPay",
    }),
    [200, 201],
    "cấu hình tài khoản sàn",
  );

  // 2) Tài khoản nhận tiền mặc định của từng ban tổ chức đã duyệt.
  const owners = new Map();
  for (const org of plan.organizers.filter((o) => o.status === "APPROVED")) {
    const owner = plan.users.find((u) => u.id === org.ownerId);
    const user = await login(owner.email, password);
    const token = await tenantToken(user, org.id);
    owners.set(org.key, { user, token });
    const bank = rnd.pick(BANKS);
    expectStatus(
      await call("PUT", "/organizer/payout-accounts/default", token, {
        bank_code: bank.code,
        bank_name: bank.name,
        branch_name: rnd.pick(BRANCHES),
        account_holder_name: asciiUpper(org.company),
        account_number: `${rnd.int(1, 9)}${rnd.digits(rnd.int(9, 12))}`,
        tax_code: org.tax,
        note: "Tài khoản nhận quyết toán doanh thu bán vé",
      }),
      [200, 201],
      `tài khoản nhận tiền ${org.key}`,
    );
  }
  info(
    `tài khoản sàn + ${owners.size} tài khoản nhận tiền của ban tổ chức (số tài khoản mã hóa AES-GCM)`,
  );

  // 3) Đối soát: VNPay chuyển tiền về theo tháng, phí cổng ~1,1%.
  const now = plan.now;
  const refunded = new Set(plan.orders.filter((o) => o.refundedAt).map((o) => o.id));
  const months = new Map();
  for (const o of plan.orders) {
    if (o.status !== "CONFIRMED" || refunded.has(o.id)) continue;
    const d = new Date(o.paidAt.getTime() + 7 * 3600_000);
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    months.set(key, (months.get(key) ?? 0) + o.total);
  }
  const settlements = [];
  for (const [key, gross] of [...months.entries()].sort()) {
    const [y, m] = key.split("-").map(Number);
    const start = new Date(Date.UTC(y, m - 1, 1) - 7 * 3600_000);
    let end = new Date(Date.UTC(y, m, 1) - 7 * 3600_000 - 1000);
    let amount = gross;
    if (end.getTime() > now - 3 * DAY) {
      // Tháng hiện tại: VNPay mới trả đến T-3; ước lượng 70% doanh số tháng.
      end = new Date(now - 3 * DAY);
      amount = Math.round(gross * 0.7);
    }
    const fee = Math.round(amount * 0.011);
    const res = await call("POST", "/admin/finance/settlements", admin.token, {
      provider: "VNPAY",
      amount_vnd: String(amount - fee),
      fee_amount_vnd: String(fee),
      bank_reference: `VNPAY-STL-${key.replace("-", "")}-${rnd.digits(6)}`,
      period_start: start.toISOString(),
      period_end: end.toISOString(),
      note: `Đối soát VNPay tháng ${m}/${y}: phí cổng 1,1%`,
    });
    if (![200, 201].includes(res.status)) {
      warn(`đối soát tháng ${key}: HTTP ${res.status} ${res.body?.code ?? ""}`);
      continue;
    }
    settlements.push({
      id: res.body.id ?? res.body.settlement?.id,
      at: new Date(Math.min(end.getTime() + 5 * DAY, now - DAY)),
    });
  }
  plan.settlements = settlements;
  info(`${settlements.length} kỳ đối soát VNPay`);

  // 4) Quyết toán cho sự kiện đã kết thúc.
  const ended = plan.events
    .filter((e) => e.status === "PUBLISHED" && e.lifecycle === "ENDED")
    .sort((a, b) => a.endAt - b.endAt);
  const outcome = new Map([
    ["standup-chuyen-nguoi-sai-gon", "NONE"], // vừa kết thúc, chưa yêu cầu
    ["dan-ca-ba-mien-hon-viet", "PENDING_APPROVAL"],
    ["neon-waves-edm-da-nang", "APPROVED"],
    ["ha-noi-jazz-nights-mua-thu", "ON_HOLD"],
    ["hiphop-underground-cypher-night", "REJECT_THEN_PAID"],
  ]);
  plan.payouts = [];
  for (const event of ended) {
    const want = outcome.get(event.key) ?? "PAID";
    if (want === "NONE") continue;
    const owner = owners.get(event.org.key);
    const request = async (note) =>
      expectStatus(
        await call("POST", `/organizer/events/${event.id}/payouts`, owner.token, { note }),
        [200, 201],
        `yêu cầu quyết toán ${event.key}`,
      );
    try {
      let payout = await request("Đề nghị quyết toán doanh thu sau sự kiện");
      const record = { event, id: payout.id, steps: ["requested"] };
      plan.payouts.push(record);
      if (want === "REJECT_THEN_PAID") {
        expectStatus(
          await call("POST", `/admin/payouts/${payout.id}/reject`, admin.token, {
            reason:
              "Tên chủ tài khoản không khớp giấy phép kinh doanh; đề nghị cập nhật rồi gửi lại.",
          }),
          [200, 201],
          "từ chối payout",
        );
        record.steps.push("rejected");
        payout = await request("Gửi lại sau khi cập nhật tài khoản nhận tiền");
        plan.payouts.push({ event, id: payout.id, steps: ["requested"] });
      }
      const current = plan.payouts.at(-1);
      if (want === "PENDING_APPROVAL") continue;
      if (want === "ON_HOLD") {
        expectStatus(
          await call("POST", `/admin/payouts/${payout.id}/hold`, admin.token, {
            reason: "Tạm giữ để đối chiếu 3 khiếu nại hoàn tiền của khán giả về vị trí ghế.",
          }),
          [200, 201],
          "tạm giữ payout",
        );
        current.steps.push("held");
        continue;
      }
      expectStatus(
        await call("POST", `/admin/payouts/${payout.id}/approve`, admin.token, {
          note: "Đã đối chiếu doanh thu và hồ sơ",
        }),
        [200, 201],
        "duyệt payout",
      );
      current.steps.push("approved");
      if (want === "APPROVED") continue;
      expectStatus(
        await call("POST", `/admin/payouts/${payout.id}/pay`, admin.token, {
          transfer_mode: "MANUAL_BANK",
          bank_reference: `FT${String(26000000000 + rnd.int(0, 999999999))}`,
          note: "Chuyển khoản Internet Banking Vietcombank",
        }),
        [200, 201],
        "ghi nhận chuyển khoản payout",
      );
      current.steps.push("paid");
    } catch (error) {
      warn(`quyết toán ${event.key}: ${error.message}`);
    }
  }
  const [{ n: paid }] = await q(
    "finance",
    "SELECT count(*)::int n FROM payouts WHERE status='PAID'",
  );
  info(`${plan.payouts.length} đợt quyết toán (${paid} đã chuyển khoản)`);
}
