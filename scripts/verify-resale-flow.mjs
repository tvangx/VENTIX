// Điều khiển luồng resale qua API thật + Kafka compose; được gọi bởi verify-resale-flow.sh (đọc cấu hình từ biến môi trường).
// Thoát 0 nếu mọi kiểm tra đạt, 1 nếu có kiểm tra sai, 2 nếu lỗi/timeout.
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import fs from "node:fs";

const require_ = createRequire(new URL("../services/resale/package.json", import.meta.url));
const { SignJWT, importPKCS8 } = require_("jose");
const { Kafka } = require_("kafkajs");
const { Pool } = require_("pg");
const { uuidv7 } = require_("uuidv7");

const env = (name, fallback) => process.env[name] ?? fallback;
const PORTS = {
  ticket: env("TICKET_PORT", "3005"),
  resale: env("RESALE_PORT", "3006"),
  payment: env("PAYMENT_PORT", "3004"),
  finance: env("FINANCE_PORT", ""),
};
const HOST = env("PGHOST_", "localhost");
const ISSUER = env("AUTH_ISSUER", "verify-resale");
const IDENTITY_URL = process.env.IDENTITY_URL; // đặt khi chạy với service trong compose: token lấy thật từ identity
const AUDIENCE = env("AUTH_AUDIENCE", "api");

const results = [];
const check = (name, ok, extra = "") => {
  results.push(ok);
  console.log(`  ${ok ? "[OK]  " : "[FAIL]"} ${name}${extra ? " — " + extra : ""}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(label, fn, ms = 40000) {
  const end = Date.now() + ms;
  for (;;) {
    try {
      const value = await fn();
      if (value) return value;
    } catch {
      /* thử lại tới hết hạn */
    }
    if (Date.now() > end) {
      check(label, false, "hết thời gian chờ");
      throw new Error(`timeout: ${label}`);
    }
    await sleep(150);
  }
}
const pool = (svc, password) =>
  new Pool({ connectionString: `postgresql://${svc}_user:${password}@${HOST}:5432/${svc}_db` });

async function main() {
  const key = IDENTITY_URL
    ? null
    : await importPKCS8(fs.readFileSync(env("PRIV_PEM"), "utf8"), "RS256");
  const sign = (sub, roles = ["USER"]) =>
    new SignJWT({ roles })
      .setProtectedHeader({ alg: "RS256" })
      .setSubject(sub)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setExpirationTime("10m")
      .sign(key);
  // Người dùng mới: ký local (service tự chạy) hoặc đăng ký + đăng nhập qua identity thật (service trong compose).
  const newUser = async () => {
    if (!IDENTITY_URL) {
      const id = randomUUID();
      return { id, token: await sign(id) };
    }
    const credentials = {
      email: `verify-${randomUUID()}@ventix.local`,
      password: `Verify-${randomUUID()}`,
    };
    const post = async (path) => {
      const response = await fetch(`${IDENTITY_URL}/v1/auth/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": randomUUID() },
        body: JSON.stringify(credentials),
      });
      if (!response.ok) throw new Error(`identity ${path} HTTP ${response.status}`);
      return response.json();
    };
    await post("register");
    const { access_token: accessToken } = await post("login");
    return {
      id: JSON.parse(Buffer.from(accessToken.split(".")[1], "base64url").toString()).sub,
      token: accessToken,
    };
  };
  const http = async (service, method, path, bearer, body, headers = {}) => {
    const response = await fetch(`http://localhost:${PORTS[service]}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${bearer}`,
        "content-type": "application/json",
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    let json = null;
    try {
      json = await response.json();
    } catch {
      /* không có body */
    }
    return { status: response.status, body: json };
  };
  const ticketDb = pool("ticket", env("PW_TICKET", "ticket_dev"));
  const resaleDb = pool("resale", env("PW_RESALE", "resale_dev"));
  const payDb = pool("payment", env("PW_PAYMENT", "payment_dev"));
  const financeDb = PORTS.finance ? pool("finance", env("PW_FINANCE", "finance_dev")) : null;
  const kafka = new Kafka({ brokers: [env("KAFKA_BROKERS", "localhost:9092")], logLevel: 0 });
  const producer = kafka.producer();
  await producer.connect();
  const send = (topic, messageKey, message) =>
    producer.send({
      topic,
      acks: -1,
      messages: [{ key: messageKey, value: JSON.stringify(message) }],
    });
  const message = (type, data, tenant, version = 1) => ({
    message_id: uuidv7(),
    type,
    version,
    occurred_at: new Date().toISOString(),
    trace_id: `verify-${type}`,
    tenant_id: tenant,
    data,
  });

  async function issueTicket() {
    const sellerUser = await newUser(),
      seller = sellerUser.id,
      event = randomUUID(),
      organizer = randomUUID(),
      order = randomUUID();
    await send(
      "booking.orders",
      order,
      message(
        "OrderConfirmed",
        {
          order_id: order,
          user_id: seller,
          event_id: event,
          payment_id: randomUUID(),
          items: [
            {
              order_item_id: randomUUID(),
              item_type: "TICKET_SEAT",
              ref_id: randomUUID(),
              quantity: 1,
              unit_price_vnd: 100,
            },
          ],
          ticket_amount_vnd: 100,
          merch_amount_vnd: 0,
          total_amount_vnd: 100,
          confirmed_at: new Date().toISOString(),
        },
        organizer,
      ),
    );
    const sellerToken = sellerUser.token;
    const ticket = await until("vé được phát hành từ OrderConfirmed qua Kafka", async () => {
      const response = await http("ticket", "GET", "/v1/tickets?limit=10", sellerToken);
      return (
        response.status === 200 && response.body.items.find((item) => item.status === "ACTIVE")
      );
    });
    return { seller, sellerToken, ticket, event, organizer };
  }
  async function listAndBuy(seller) {
    const listing = await http(
      "resale",
      "POST",
      "/v1/listings",
      seller.sellerToken,
      { ticket_id: seller.ticket.id, ask_price_vnd: 120 },
      { "idempotency-key": randomUUID() },
    );
    check("niêm yết (freeze vé qua HTTP nội bộ)", listing.status === 201, `HTTP ${listing.status}`);
    const buyerUser = await newUser(),
      buyer = buyerUser.id,
      buyerToken = buyerUser.token;
    const order = await http(
      "resale",
      "POST",
      `/v1/listings/${listing.body.id}/purchase`,
      buyerToken,
      undefined,
      { "idempotency-key": randomUUID() },
    );
    check(
      "mua tạo đơn ở giá server",
      order.status === 200 &&
        order.body.amount_vnd === "120" &&
        order.body.status === "AWAITING_PAYMENT",
      `HTTP ${order.status}`,
    );
    return { listing: listing.body, buyer, buyerToken, order: order.body };
  }
  async function pay(buyer) {
    return until("payable sang Payment qua Kafka, thanh toán được tạo", async () => {
      const response = await http(
        "payment",
        "POST",
        "/v1/payments",
        buyer.buyerToken,
        { resale_order_id: buyer.order.id, provider: "MOCK" },
        { "idempotency-key": randomUUID() },
      );
      if (response.status === 409) return false;
      if (response.status !== 201)
        throw new Error(`payment ${response.status} ${JSON.stringify(response.body)}`);
      return response;
    });
  }
  const orderState = async (buyer) =>
    (
      await resaleDb.query("select status,failure_code from resale_orders where id=$1", [
        buyer.order.id,
      ])
    ).rows[0];
  const refundsOf = async (buyer) =>
    (
      await payDb.query(
        "select r.status,r.reason from refunds r join payments p on p.id=r.payment_id where p.ref_id=$1",
        [buyer.order.id],
      )
    ).rows;

  // Giải ngân cho người bán: ResaleEscrowReleased → payout PENDING_APPROVAL (phí 5%) → Admin duyệt/tạm giữ/tiếp tục/ghi chuyển khoản.
  async function sellerPayoutFlow(seller, buyer) {
    if (!financeDb) {
      console.log(
        "  [BỎ QUA] finance chưa chạy (FINANCE_PORT trống): bước payout người bán không được kiểm tra",
      );
      return;
    }
    let adminToken;
    if (!IDENTITY_URL) {
      adminToken = await sign(randomUUID(), ["ADMIN"]);
    } else if (env("ADMIN_EMAIL", "") && env("ADMIN_PASSWORD", "")) {
      const login = await fetch(`${IDENTITY_URL}/v1/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": randomUUID() },
        body: JSON.stringify({ email: env("ADMIN_EMAIL"), password: env("ADMIN_PASSWORD") }),
      });
      if (!login.ok) throw new Error(`identity login admin HTTP ${login.status}`);
      adminToken = (await login.json()).access_token;
    } else {
      console.log(
        "  [BỎ QUA] thiếu ADMIN_EMAIL/ADMIN_PASSWORD: bước payout người bán không được kiểm tra",
      );
      return;
    }
    const admin = (method, path, body) =>
      http("finance", method, path, adminToken, body, { "idempotency-key": randomUUID() });
    const payout = await until(
      "payout PENDING_APPROVAL được ghi nhận từ ResaleEscrowReleased",
      async () => {
        const row = (
          await financeDb.query(
            "select id,status,gross_amount_vnd::text g,platform_fee_vnd::text f,payout_amount_vnd::text n from resale_payouts where resale_order_id=$1",
            [buyer.order.id],
          )
        ).rows[0];
        return row;
      },
    );
    check(
      "payout PENDING_APPROVAL, gộp 120 − phí 5% = 6 → người bán nhận 114",
      payout.status === "PENDING_APPROVAL" &&
        payout.g === "120" &&
        payout.f === "6" &&
        payout.n === "114",
      JSON.stringify(payout),
    );
    const noAccount = await admin("POST", `/v1/admin/resale-payouts/${payout.id}/approve`);
    check(
      "chưa có tài khoản nhận tiền thì không duyệt được (409)",
      noAccount.status === 409,
      `HTTP ${noAccount.status}`,
    );
    const account = await http("finance", "PUT", "/v1/me/payout-account", seller.sellerToken, {
      bank_code: "VCB",
      bank_name: "Vietcombank",
      account_holder_name: "NGUYEN VAN A",
      account_number: "0123456789",
    });
    check(
      "người bán đăng ký tài khoản nhận tiền (che số)",
      account.status === 200 && account.body.account_number_masked === "******6789",
      `HTTP ${account.status}`,
    );
    const hold = await admin("POST", `/v1/admin/resale-payouts/${payout.id}/hold`, {
      reason: "đối soát khiếu nại",
    });
    check(
      "Admin tạm giữ payout",
      hold.status === 201 && hold.body.status === "ON_HOLD",
      `HTTP ${hold.status}`,
    );
    const approveHeld = await admin("POST", `/v1/admin/resale-payouts/${payout.id}/approve`);
    check(
      "đang tạm giữ thì không duyệt được (409)",
      approveHeld.status === 409,
      `HTTP ${approveHeld.status}`,
    );
    const resume = await admin("POST", `/v1/admin/resale-payouts/${payout.id}/resume`);
    check(
      "Admin tiếp tục payout → quay lại PENDING_APPROVAL",
      resume.status === 201 && resume.body.status === "PENDING_APPROVAL",
      `HTTP ${resume.status}`,
    );
    const approve = await admin("POST", `/v1/admin/resale-payouts/${payout.id}/approve`);
    check(
      "Admin duyệt payout, chụp tài khoản",
      approve.status === 201 && approve.body.status === "APPROVED",
      `HTTP ${approve.status}`,
    );
    const reference = `FT${Date.now()}`;
    const bankDetails = await http(
      "finance",
      "GET",
      `/v1/admin/resale-payouts/${payout.id}/bank-details`,
      adminToken,
    );
    check(
      "Admin xem được số tài khoản đầy đủ để chuyển khoản",
      bankDetails.status === 200 && bankDetails.body.account_number === "0123456789",
      `HTTP ${bankDetails.status}`,
    );
    const noCash = await admin("POST", `/v1/admin/resale-payouts/${payout.id}/pay`, {
      bank_reference: reference,
    });
    if (noCash.status === 409 && noCash.body?.code === "INSUFFICIENT_PLATFORM_CASH") {
      const platform = await http(
        "finance",
        "PUT",
        "/v1/admin/finance/platform-account",
        adminToken,
        {
          bank_code: "VCB",
          bank_name: "Vietcombank",
          account_holder_name: "CONG TY VENTIX",
          account_number: "990011223344",
          gateway_provider: "VNPAY",
        },
      );
      const settlement = await admin("POST", "/v1/admin/finance/settlements", {
        provider: "VNPAY",
        amount_vnd: "114",
        bank_reference: `VNP-${randomUUID().slice(0, 12)}`,
        period_end: new Date().toISOString(),
      });
      check(
        "quỹ sàn thiếu tiền: bị từ chối; cấp tiền bằng đối soát cổng thanh toán",
        platform.status === 200 && settlement.status === 201,
        `${platform.status}/${settlement.status}`,
      );
    }
    const paid =
      noCash.status === 201
        ? noCash
        : await admin("POST", `/v1/admin/resale-payouts/${payout.id}/pay`, {
            bank_reference: reference,
          });
    check(
      "Admin ghi nhận chuyển khoản → PAID",
      paid.status === 201 && paid.body.status === "PAID",
      paid.status === 201
        ? `HTTP ${paid.status}`
        : `HTTP ${paid.status} ${JSON.stringify(paid.body)}`,
    );
    const ledger = (
      await financeDb.query(
        "select account, sum(debit_vnd)::text d, sum(credit_vnd)::text c from ledger_entries where ref_id=$1 and txn_id in (select id from ledger_transactions where kind='RESALE_PAYOUT_DISBURSED') group by account order by account",
        [payout.id],
      )
    ).rows;
    {
      check(
        "bút toán chi trả cân (nợ SELLER_PAYABLE 114 / có PLATFORM_CASH 114)",
        ledger.some((r) => r.account === "SELLER_PAYABLE" && r.d === "114") &&
          ledger.some((r) => r.account === "PLATFORM_CASH" && r.c === "114"),
        JSON.stringify(ledger),
      );
    }
    const announced = await until(
      "ResalePayoutPaid được phát đúng một lần qua Outbox",
      async () => {
        const rows = (
          await financeDb.query(
            "select published_at from outbox_events where event_type='ResalePayoutPaid' and payload->'data'->>'payout_id'=$1",
            [payout.id],
          )
        ).rows;
        return rows.length === 1 && rows[0].published_at ? rows : false;
      },
    );
    check("ResalePayoutPaid đã publish", announced.length === 1);
    const again = await admin("POST", `/v1/admin/resale-payouts/${payout.id}/hold`, {
      reason: "muộn",
    });
    check("đã PAID thì không tạm giữ được (409)", again.status === 409, `HTTP ${again.status}`);
  }

  console.log("\n# Luồng 1: mua, thanh toán, escrow, chuyển quyền, giải ngân");
  const s1 = await issueTicket();
  const b1 = await listAndBuy(s1);
  await pay(b1);
  await until("đơn COMPLETED", async () => (await orderState(b1)).status === "COMPLETED");
  check("đơn COMPLETED sau vòng Payment → Resale → Ticket", true);
  const t1 = (
    await ticketDb.query("select owner_user_id,status,secret_version from tickets where id=$1", [
      s1.ticket.id,
    ])
  ).rows[0];
  check(
    "vé sang người mua, secret_version 2",
    t1.owner_user_id === b1.buyer && t1.status === "ACTIVE" && t1.secret_version === 2,
    JSON.stringify(t1),
  );
  const sellerQr = await http("ticket", "GET", `/v1/tickets/${s1.ticket.id}/token`, s1.sellerToken);
  const buyerQr = await http("ticket", "GET", `/v1/tickets/${s1.ticket.id}/token`, b1.buyerToken);
  check(
    "người bán mất QR, người mua nhận QR phiên bản 2",
    sellerQr.status === 404 && buyerQr.status === 200 && buyerQr.body.secret_version === 2,
  );
  const escrow = (
    await resaleDb.query(
      "select status,amount_vnd::text from escrow_holds where resale_order_id=$1",
      [b1.order.id],
    )
  ).rows[0];
  check(
    "escrow HELD đúng số tiền",
    escrow?.status === "HELD" && escrow.amount_vnd === "120",
    JSON.stringify(escrow),
  );
  const payments = (
    await payDb.query("select status,purpose from payments where ref_id=$1", [b1.order.id])
  ).rows;
  check(
    "đúng một payment RESALE SUCCEEDED dù IPN trùng",
    payments.length === 1 && payments[0].status === "SUCCEEDED" && payments[0].purpose === "RESALE",
  );
  await send(
    "event.lifecycle",
    s1.event,
    message(
      "EventApproved",
      {
        event_id: s1.event,
        organizer_id: s1.organizer,
        title: "Verify",
        start_at: "2026-11-12T00:00:00.000Z",
        end_at: new Date(Date.now() - 48 * 3600e3).toISOString(),
        event_version: 1,
        seat_map_version: 1,
        ticket_classes: [],
        sale_phases: [],
      },
      s1.organizer,
      2,
    ),
  );
  await until(
    "escrow RELEASED sau khi sự kiện kết thúc 24 giờ",
    async () =>
      (
        await resaleDb.query("select status from escrow_holds where resale_order_id=$1", [
          b1.order.id,
        ])
      ).rows[0].status === "RELEASED",
  );
  check("escrow RELEASED bởi worker", true);

  console.log(
    "\n# Luồng 1b: payout người bán (finance): duyệt → tạm giữ → tiếp tục → chuyển khoản",
  );
  await sellerPayoutFlow(s1, b1);

  console.log("\n# Luồng 2: thanh toán đến muộn → hoàn tiền");
  const s2 = await issueTicket();
  const b2 = await listAndBuy(s2);
  await until(
    "payable đã tới Payment",
    async () =>
      (await payDb.query("select 1 from payables where ref_id=$1", [b2.order.id])).rowCount === 1,
  );
  await resaleDb.query(
    "update resale_orders set expires_at=now()-interval '1 second' where id=$1",
    [b2.order.id],
  );
  await until("đơn EXPIRED bởi job quét", async () => (await orderState(b2)).status === "EXPIRED");
  await pay(b2);
  await until("đơn REFUNDED", async () => (await orderState(b2)).status === "REFUNDED");
  const refunds2 = await refundsOf(b2);
  check(
    "Payment hoàn tiền thanh toán muộn (LATE_PAYMENT, SUCCEEDED)",
    refunds2.length === 1 &&
      refunds2[0].status === "SUCCEEDED" &&
      refunds2[0].reason === "LATE_PAYMENT",
    JSON.stringify(refunds2),
  );
  const t2 = (await ticketDb.query("select owner_user_id from tickets where id=$1", [s2.ticket.id]))
    .rows[0];
  check("vé vẫn thuộc người bán", t2.owner_user_id === s2.seller);

  console.log("\n# Luồng 3: chuyển quyền thất bại → hoàn tiền");
  const s3 = await issueTicket();
  const listing3 = await http(
    "resale",
    "POST",
    "/v1/listings",
    s3.sellerToken,
    { ticket_id: s3.ticket.id, ask_price_vnd: 120 },
    { "idempotency-key": randomUUID() },
  );
  check("niêm yết", listing3.status === 201);
  await ticketDb.query("update tickets set status='REVOKED' where id=$1", [s3.ticket.id]);
  const buyerUser3 = await newUser(),
    buyer3 = buyerUser3.id,
    buyerToken3 = buyerUser3.token;
  const order3 = await http(
    "resale",
    "POST",
    `/v1/listings/${listing3.body.id}/purchase`,
    buyerToken3,
    undefined,
    { "idempotency-key": randomUUID() },
  );
  const b3 = { listing: listing3.body, buyer: buyer3, buyerToken: buyerToken3, order: order3.body };
  await pay(b3);
  await until(
    "đơn REFUNDED sau TicketTransferFailed",
    async () => (await orderState(b3)).status === "REFUNDED",
  );
  const refunds3 = await refundsOf(b3);
  check(
    "hoàn tiền reason TRANSFER_FAILED, SUCCEEDED",
    refunds3.length === 1 &&
      refunds3[0].reason === "TRANSFER_FAILED" &&
      refunds3[0].status === "SUCCEEDED",
    JSON.stringify(refunds3),
  );
  const escrow3 = (
    await resaleDb.query("select status from escrow_holds where resale_order_id=$1", [b3.order.id])
  ).rows[0];
  check("escrow REFUNDED", escrow3?.status === "REFUNDED");

  await sleep(1500);
  const stuck = (
    await Promise.all(
      [ticketDb, resaleDb, payDb, financeDb]
        .filter(Boolean)
        .map(
          async (db) =>
            (
              await db.query(
                "select count(*)::int c from outbox_events where published_at is null and created_at < now()-interval '10 seconds'",
              )
            ).rows[0].c,
        ),
    )
  ).reduce((a, b) => a + b, 0);
  check("không có Outbox nào kẹt chưa publish ở các DB", stuck === 0, `kẹt=${stuck}`);

  await producer.disconnect();
  await Promise.all([ticketDb.end(), resaleDb.end(), payDb.end(), financeDb?.end()]);
  const failed = results.filter((ok) => !ok).length;
  console.log(`\n  ${results.length - failed}/${results.length} kiểm tra đạt`);
  return failed ? 1 : 0;
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error("  [LỖI]", error.message);
    process.exit(2);
  },
);
