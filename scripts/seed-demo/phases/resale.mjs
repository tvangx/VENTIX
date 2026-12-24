// Sàn bán lại qua API thật của resale/ticket/finance:
// niêm yết (đóng băng vé), hủy niêm yết, mua (đơn resale), thanh toán VNPay (ghi payment SUCCEEDED +
// PaymentSucceeded vì sandbox VNPay cần trình duyệt), chuyển quyền vé (xoay secret), escrow,
// check-in người mua → giải phóng escrow → payout người bán (duyệt/chi), khiếu nại.
import { randomUUID, createHash } from "node:crypto";
import {
  createRandom,
  detId,
  drainOutbox,
  expectStatus,
  http,
  info,
  iso,
  login,
  message,
  outbox,
  q,
  tenantToken,
  tx,
  waitFor,
  warn,
} from "../lib/core.mjs";
import { BANKS } from "../data/people.mjs";

const round10k = (n) => Math.max(10000, Math.round(n / 10000) * 10000);

export async function seedResale(plan, { password, adminPassword }) {
  const rnd = createRandom(9090);
  const sessions = new Map();
  const session = async (user) => {
    if (!sessions.has(user.id)) sessions.set(user.id, await login(user.email, password));
    return sessions.get(user.id);
  };
  const byId = new Map(plan.users.map((u) => [u.id, u]));
  const admin = await login(plan.admin.email, adminPassword);

  const upcoming = plan.events.filter(
    (e) =>
      e.status === "PUBLISHED" &&
      e.lifecycle === "UPCOMING" &&
      e.startAt.getTime() - plan.now > 2 * 24 * 3600_000,
  );
  const live = plan.events.find((e) => e.key === "le-hoi-am-thuc-am-nhac-pho-bien");
  const eventIds = [...upcoming, live].map((e) => e.id);
  const tickets = await q(
    "ticket",
    `SELECT id, event_id, owner_user_id, unit_price_vnd::bigint AS price, gate_id FROM tickets
     WHERE status='ACTIVE' AND event_id = ANY($1::uuid[]) ORDER BY id`,
    [eventIds],
  );
  // Mỗi người bán tối đa 1 vé; vé của buyer@ được chọn riêng bên dưới.
  const seen = new Set([plan.demo.buyer.id]);
  const pool = rnd.shuffle(tickets).filter((t) => {
    if (seen.has(t.owner_user_id) || byId.get(t.owner_user_id)?.status !== "ACTIVE") return false;
    seen.add(t.owner_user_id);
    return true;
  });
  const liveTickets = pool.filter((t) => t.event_id === live.id).slice(0, 3);
  const upcomingTickets = pool.filter((t) => t.event_id !== live.id).slice(0, 40);
  // Tài khoản demo buyer@ cũng có hoạt động resale: bán vé ở sự kiện đang diễn ra (người mua check-in →
  // payout), rao 1 vé dư của sự kiện có từ 2 vé trở lên (tin còn mở), và mua 1 vé resale.
  const demoId = plan.demo.buyer.id;
  const demoTickets = tickets.filter((t) => t.owner_user_id === demoId);
  const demoLive = demoTickets.find((t) => t.event_id === live.id);
  if (demoLive) liveTickets.splice(1, 0, demoLive);
  // Rao một vé Marathon của buyer@; vé của Sóng Âm để dành cho demo soát vé.
  const spareEvent = plan.events.find((e) => e.key === "vietrun-ha-noi-marathon-2027");
  const demoSpare = demoTickets.find((t) => t.event_id === spareEvent.id);
  if (demoSpare) upcomingTickets.push(demoSpare); // sau vị trí 16 → không bị mua, tin còn mở

  const buyers = rnd
    .shuffle(plan.buyers.filter((b) => b.status === "ACTIVE" && !seen.has(b.id)))
    .slice(0, 30);
  let buyerIdx = 0;

  const listings = [];
  const list = async (t) => {
    const seller = await session(byId.get(t.owner_user_id));
    const price = Number(t.price);
    const ask = Math.min(
      Math.floor((price * 1.2) / 1000) * 1000,
      round10k(price * (0.92 + rnd.next() * 0.26)),
    );
    const res = await http("resale", "POST", "/v1/listings", {
      token: seller.token,
      key: randomUUID(),
      body: { ticket_id: t.id, ask_price_vnd: ask },
    });
    if (res.status !== 201) {
      warn(`niêm yết vé ${t.id.slice(0, 8)}: HTTP ${res.status} ${res.body?.code ?? ""}`);
      return null;
    }
    const listing = { ...res.body, ticket: t, seller };
    listings.push(listing);
    return listing;
  };

  // Thanh toán đơn resale: payment-service tạo payable từ ResaleOrderAwaitingPayment; ghi payment SUCCEEDED.
  let txnSeq = plan.resaleTxnStart;
  const pay = async (order, buyer, listing) => {
    await waitFor(
      "payable resale được tạo",
      async () =>
        (
          await q("payment", "SELECT 1 FROM payables WHERE purpose='RESALE' AND ref_id=$1", [
            order.id,
          ])
        ).length,
    );
    const paymentId = detId(`resale-payment:${order.id}`);
    const paidAt = new Date();
    txnSeq += rnd.int(20, 900);
    const txnNo = String(txnSeq);
    await tx("payment", async (client) => {
      await client.query(
        `INSERT INTO payments (id,purpose,ref_id,user_id,event_id,provider,amount_vnd,status,idempotency_key,request_hash,redirect_url,expires_at,paid_at,trace_id,created_at,updated_at,version)
         VALUES ($1,'RESALE',$2,$3,$4,'VNPAY',$5,'SUCCEEDED',$6,$7,$8,$9,$10,$11,$10,$10,1)`,
        [
          paymentId,
          order.id,
          buyer.id,
          listing.ticket.event_id,
          Number(order.amount_vnd),
          randomUUID(),
          createHash("sha256").update(paymentId).digest("hex"),
          `https://sandbox.vnpaytest.vn/paymentv2/vpcpay.html?vnp_TxnRef=${paymentId.replace(/-/g, "")}`,
          new Date(paidAt.getTime() + 10 * 60_000),
          paidAt,
          detId(`trace:${paymentId}`),
        ],
      );
      await client.query(
        `INSERT INTO payment_transactions (id,payment_id,provider_txn_id,kind,signature_valid,raw_payload,received_at,created_at)
         VALUES ($1,$2,$3,'PAY',true,$4,$5,$5)`,
        [
          detId(`resale-txn:${order.id}`),
          paymentId,
          `VNPAY:${txnNo}`,
          JSON.stringify({ response: "00/00", succeeded: true, provider_txn_id: txnNo }),
          paidAt,
        ],
      );
      await outbox(
        client,
        message(
          "PaymentSucceeded",
          {
            payment_id: paymentId,
            purpose: "RESALE",
            resale_order_id: order.id,
            amount_vnd: Number(order.amount_vnd),
            provider: "VNPAY",
            provider_txn_id: txnNo,
            paid_at: iso(paidAt),
          },
          { at: paidAt },
        ),
        order.id,
      );
    });
  };

  const buy = async (listing, buyerUser = buyers[buyerIdx++ % buyers.length]) => {
    const buyer = await session(buyerUser);
    const res = await http("resale", "POST", `/v1/listings/${listing.id}/purchase`, {
      token: buyer.token,
      key: randomUUID(),
    });
    if (res.status !== 200) {
      warn(`mua listing ${listing.id.slice(0, 8)}: HTTP ${res.status} ${res.body?.code ?? ""}`);
      return null;
    }
    await pay(res.body, buyer, listing);
    return { order: res.body, buyer, listing };
  };

  // 1) Niêm yết.
  for (const t of [...upcomingTickets, ...liveTickets]) await list(t);
  const liveListings = listings.filter((l) => l.ticket.event_id === live.id);
  const upListings = listings.filter((l) => l.ticket.event_id !== live.id);

  // 2) Người bán hủy một số tin.
  for (const listing of upListings.slice(0, 4)) {
    const res = await http("resale", "POST", `/v1/listings/${listing.id}/cancel`, {
      token: listing.seller.token,
      key: randomUUID(),
    });
    if (![200, 201].includes(res.status))
      warn(`hủy listing: HTTP ${res.status} ${res.body?.code ?? ""}`);
  }
  // 3) Mua: 12 tin của sự kiện sắp diễn ra + toàn bộ tin của sự kiện đang diễn ra.
  const purchases = [];
  for (const [i, listing] of [...upListings.slice(4, 16), ...liveListings].entries()) {
    const p = await buy(listing, i === 0 ? plan.demo.buyer : undefined);
    if (p) purchases.push(p);
  }
  await drainOutbox("payment");
  await waitFor("đơn resale hoàn tất + vé được chuyển quyền", async () => {
    const rows = await q(
      "resale",
      "SELECT count(*)::int n FROM resale_orders WHERE status='COMPLETED' AND id = ANY($1::uuid[])",
      [purchases.map((p) => p.order.id)],
    );
    return rows[0].n === purchases.length;
  });
  info(
    `${listings.length} tin niêm yết (4 đã hủy), ${purchases.length} giao dịch hoàn tất, vé đã chuyển quyền`,
  );

  // 4) Sự kiện đang diễn ra: người mua check-in → escrow giải phóng → payout cho người bán.
  const livePurchases = purchases.filter((p) => p.listing.ticket.event_id === live.id);
  const staffUser = plan.staff.get(live.org.key)?.[0];
  if (staffUser && livePurchases.length) {
    const staff = await session(staffUser);
    const staffToken = await tenantToken(staff, live.organizerId);
    for (const p of livePurchases) {
      const ticketId = p.listing.ticket.id;
      const tok = expectStatus(
        await http("ticket", "GET", `/v1/tickets/${ticketId}/token`, { token: p.buyer.token }),
        [200],
        "lấy mã vé",
      );
      const [{ gate_id: gateId }] = await q("ticket", "SELECT gate_id FROM tickets WHERE id=$1", [
        ticketId,
      ]);
      // Bảo đảm nhân viên được phân công ở cổng của vé (API kiểm tra phân công).
      await q(
        "ticket",
        `INSERT INTO staff_assignments (id,gate_id,event_id,organizer_id,staff_user_id,version,created_at,updated_at)
         VALUES ($1,$2,$3,$4,$5,1,now(),now()) ON CONFLICT (gate_id, staff_user_id) DO NOTHING`,
        [
          detId(`assign:${gateId}:${staffUser.id}`),
          gateId,
          live.id,
          live.organizerId,
          staffUser.id,
        ],
      );
      const res = await http("ticket", "POST", "/v1/check-ins", {
        token: staffToken,
        key: randomUUID(),
        body: {
          event_id: live.id,
          gate_id: gateId,
          qr: {
            version: 1,
            ticket_id: ticketId,
            secret_version: tok.secret_version,
            token: tok.token,
          },
        },
      });
      if (res.status !== 200 || res.body?.result !== "ACCEPTED")
        warn(
          `check-in người mua resale: HTTP ${res.status} ${res.body?.result ?? res.body?.code ?? ""}`,
        );
    }
    await waitFor(
      "finance tạo payout cho người bán resale",
      async () =>
        (await q("finance", "SELECT count(*)::int n FROM resale_payouts"))[0].n >=
        livePurchases.length,
    );
    const payouts = await q("finance", "SELECT id, seller_id FROM resale_payouts ORDER BY id");
    // Payout của buyer@ ở vị trí 1: đã duyệt và đã chuyển khoản.
    const demoAt = payouts.findIndex((p) => p.seller_id === demoId);
    if (demoAt > 0) payouts.splice(1, 0, ...payouts.splice(demoAt, 1));
    for (const [i, payout] of payouts.entries()) {
      const seller = await session(byId.get(payout.seller_id));
      const bank = rnd.pick(BANKS);
      expectStatus(
        await http("finance", "PUT", "/v1/me/payout-account", {
          token: seller.token,
          key: randomUUID(),
          body: {
            bank_code: bank.code,
            bank_name: bank.name,
            account_holder_name:
              byId
                .get(payout.seller_id)
                .displayName?.normalize("NFD")
                .replace(/[\u0300-\u036f]/g, "")
                .replace(/đ/gi, "D")
                .toUpperCase() ?? "KHACH HANG VENTIX",
            account_number: `${rnd.int(1, 9)}${rnd.digits(10)}`,
          },
        }),
        [200, 201],
        "tài khoản nhận tiền người bán",
      );
      if (i === payouts.length - 1) continue; // để lại 1 payout chờ duyệt
      expectStatus(
        await http("finance", "POST", `/v1/admin/resale-payouts/${payout.id}/approve`, {
          token: admin.token,
          key: randomUUID(),
          body: {},
        }),
        [200, 201],
        "duyệt payout resale",
      );
      if (i === 0) continue; // 1 payout đã duyệt, chờ chuyển khoản
      expectStatus(
        await http("finance", "POST", `/v1/admin/resale-payouts/${payout.id}/pay`, {
          token: admin.token,
          key: randomUUID(),
          body: {
            bank_reference: `FT${String(26100000000 + rnd.int(0, 99999999))}`,
            note: "Chuyển khoản Vietcombank cho người bán",
          },
        }),
        [200, 201],
        "chi payout resale",
      );
    }
    info(
      `${livePurchases.length} người mua resale đã check-in → ${payouts.length} payout người bán`,
    );
  }

  // 5) Một khiếu nại của người mua.
  const disputed = purchases.find(
    (p) => p.listing.ticket.event_id !== live.id && p.buyer.id !== plan.demo.buyer.id,
  );
  if (disputed) {
    const res = await http("resale", "POST", `/v1/resale-orders/${disputed.order.id}/disputes`, {
      token: disputed.buyer.token,
      key: randomUUID(),
      body: {
        reason:
          "Người bán mô tả ghế gần sân khấu nhưng vé thực tế ở khu phía sau; đề nghị kiểm tra.",
      },
    });
    if (![200, 201].includes(res.status))
      warn(`mở khiếu nại: HTTP ${res.status} ${res.body?.code ?? ""}`);
  }
  plan.resale = { listings: listings.length, purchases: purchases.length };
}
