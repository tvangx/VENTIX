// Hoàn thiện: lượt xem/click cho gợi ý AI, trạng thái email lịch sử, liên hệ thông báo, và
// lùi `created_at` của bản ghi do consumer tạo (consumer đóng dấu now()) về đúng thời điểm nghiệp vụ.
import { spawnSync } from "node:child_process";
import {
  DAY,
  HOUR,
  MINUTE,
  createRandom,
  env,
  info,
  q,
  root,
  tx,
  waitFor,
  warn,
} from "../lib/core.mjs";

export async function seedAiInteractions(plan) {
  const rnd = createRandom(31337);
  const published = plan.events.filter((e) => e.status === "PUBLISHED" || e.status === "CANCELLED");
  await waitFor("ai-service ingest đủ sự kiện", async () => {
    const [{ n }] = await q(
      "ai",
      "SELECT count(*)::int n FROM items WHERE ref_id = ANY($1::uuid[])",
      [published.map((e) => e.id)],
    );
    return n === published.length;
  });
  const items = await q("ai", "SELECT id, ref_id, item_type FROM items");
  const itemOf = new Map(items.map((i) => [i.ref_id, i.id]));
  const rows = [];
  const now = plan.now;
  // Người mua xem sự kiện trước khi mua; khách vãng lai xem nhiều sự kiện đang bán.
  for (const order of plan.orders) {
    const item = itemOf.get(order.event.id);
    if (!item) continue;
    const views = rnd.int(1, 4);
    for (let i = 0; i < views; i++) {
      const at = new Date(order.createdAt.getTime() - rnd.int(2, 72 * 60) * MINUTE);
      rows.push([order.buyer.id, null, item, "VIEW", at]);
    }
    if (rnd.chance(0.6))
      rows.push([
        order.buyer.id,
        null,
        item,
        "CLICK",
        new Date(order.createdAt.getTime() - rnd.int(1, 30) * MINUTE),
      ]);
  }
  const onSale = published.filter((e) => e.status === "PUBLISHED" && e.endAt.getTime() > now);
  for (let i = 0; i < 9000; i++) {
    const event = rnd.weighted(onSale.map((e) => [e, (e.spec.sold ?? 0.1) + 0.15]));
    const item = itemOf.get(event.id);
    if (!item) continue;
    const at = new Date(now - Math.pow(rnd.next(), 1.6) * 40 * DAY);
    const anonymous = rnd.chance(0.55);
    const user = anonymous ? null : rnd.pick(plan.buyers).id;
    rows.push([
      user,
      anonymous ? `anon-${rnd.digits(10)}` : null,
      item,
      rnd.chance(0.18) ? "CLICK" : "VIEW",
      at,
    ]);
  }
  await tx("ai", async (client) => {
    for (let i = 0; i < rows.length; i += 2000) {
      const part = rows.slice(i, i + 2000);
      await client.query(
        `INSERT INTO interactions (user_id, anonymous_id, item_id, kind, created_at)
         SELECT * FROM unnest($1::uuid[], $2::text[], $3::uuid[], $4::text[], $5::timestamptz[])`,
        [0, 1, 2, 3, 4].map((k) => part.map((r) => r[k])),
      );
    }
  });
  info(`${rows.length} lượt xem/click cho gợi ý AI`);
  const reco = aiTool("rebuild-reco.js");
  if (reco.status === 0) info("ai: đã tính lại bảng hàng xóm gợi ý (rebuild-reco)");
  else warn(`không chạy được rebuild-reco (${lastLine(reco)}); AI tự làm mới theo chu kỳ`);

  // Máy mới dựng chưa chạy `make seed`: trợ lý chat chưa có tài liệu nào để trả lời.
  const [{ n: documents }] = await q("ai", "SELECT count(*)::int n FROM faq_documents");
  if (documents) return;
  const kb = aiTool("seed-kb.js");
  if (kb.status === 0) info("ai: kho tri thức đang trống, đã nạp tài liệu cho trợ lý chat");
  else warn(`không nạp được kho tri thức (${lastLine(kb)}); chạy tay: make seed-ai`);
}

const compose = (...args) =>
  spawnSync(
    "docker",
    [
      "compose",
      ...(
        env.SEED_COMPOSE_ARGS ??
        "--env-file .env -f infra/compose/docker-compose.yml -f infra/compose/docker-compose.dev-apps.yml"
      )
        .split(/\s+/)
        .filter(Boolean),
      ...args,
    ],
    { cwd: root, encoding: "utf8" },
  );
const aiTool = (file) => compose("exec", "-T", "ai", "node", `services/ai/dist/tools/${file}`);
const lastLine = (result) => (result.stderr || result.stdout || "").trim().split("\n").pop();

/** Email lịch sử coi như đã gửi; sau đó mới thêm user_contacts để không gửi lại hàng nghìn email cũ. */
export async function finalizeNotifications(plan) {
  await waitFor("notification tạo đủ thông báo đơn hàng", async () => {
    const rows = await q(
      "notification",
      `SELECT t.code, count(*)::int n FROM notifications n JOIN templates t ON t.id=n.template_id
       WHERE t.code IN ('order-confirmed','tickets-issued') AND n.channel='EMAIL' GROUP BY t.code`,
    );
    const want = plan.orders.filter((o) => o.status === "CONFIRMED").length;
    return rows.length === 2 && rows.every((r) => r.n >= want);
  });
  await tx("notification", async (client) => {
    await client.query(
      `INSERT INTO delivery_logs (notification_id, provider, status, created_at)
       SELECT id, 'SMTP', 'SENT', created_at + interval '4 seconds' FROM notifications WHERE channel='EMAIL' AND status='PENDING'`,
    );
    await client.query(
      "UPDATE notifications SET status='SENT', attempts=1 WHERE channel='EMAIL' AND status='PENDING'",
    );
    const values = plan.users.map((u) => [u.id, u.email, u.createdAt]);
    await client.query(
      `INSERT INTO user_contacts (user_id, email, created_at)
       SELECT * FROM unnest($1::uuid[], $2::text[], $3::timestamptz[]) ON CONFLICT DO NOTHING`,
      [values.map((v) => v[0]), values.map((v) => v[1]), values.map((v) => v[2])],
    );
  });
  const [{ n }] = await q("notification", "SELECT count(*)::int n FROM notifications");
  info(`${n} thông báo (email lịch sử đánh dấu đã gửi), ${plan.users.length} địa chỉ liên hệ`);
}

/** Đưa thời điểm của bản ghi phái sinh về thời điểm nghiệp vụ thật (đơn thanh toán, hoàn tiền, payout...). */
export async function backdate(plan) {
  const confirmed = plan.orders.filter((o) => o.status === "CONFIRMED");
  const ids = confirmed.map((o) => o.id);
  const paid = confirmed.map((o) => new Date(o.paidAt.getTime() + 3000));
  const unnest = "unnest($1::uuid[], $2::timestamptz[]) AS m(order_id, at)";

  await tx("ticket", async (client) => {
    await client.query(
      `UPDATE ticket_issuances x SET created_at=m.at FROM ${unnest} WHERE x.order_id=m.order_id`,
      [ids, paid],
    );
    await client.query(
      `UPDATE tickets x SET created_at=m.at, updated_at=GREATEST(m.at, LEAST(x.updated_at, m.at + interval '1 minute'))
       FROM ${unnest} WHERE x.order_id=m.order_id`,
      [ids, paid],
    );
    // Vé đã check-in: cập nhật lần cuối = lúc quét.
    await client.query(
      `UPDATE tickets t SET updated_at=c.at FROM (SELECT ticket_id, max(scanned_at) at FROM checkin_logs WHERE result='ACCEPTED' GROUP BY ticket_id) c
       WHERE t.id=c.ticket_id`,
    );
    await client.query(
      `UPDATE ticket_secrets s SET created_at=t.created_at FROM tickets t WHERE s.ticket_id=t.id AND s.version=1`,
    );
    await client
      .query(
        `UPDATE nft_mints n SET created_at=t.created_at, updated_at=t.created_at + interval '20 seconds', next_attempt_at=t.created_at FROM tickets t WHERE n.ticket_id=t.id`,
      )
      .catch(() => undefined);
  });

  const refunded = plan.orders.filter((o) => o.refundedAt);
  await tx("finance", async (client) => {
    await client.query("SET LOCAL session_replication_role = replica"); // sổ cái append-only
    await client.query(
      `UPDATE finance_orders x SET created_at=m.at FROM ${unnest} WHERE x.id=m.order_id`,
      [ids, paid],
    );
    await client.query(
      `UPDATE revenue_records x SET created_at=m.at, updated_at=m.at FROM ${unnest} WHERE x.order_id=m.order_id`,
      [ids, paid],
    );
    await client.query(
      `UPDATE ledger_transactions x SET created_at=m.at FROM ${unnest} WHERE x.order_id=m.order_id AND x.kind='SALE'`,
      [ids, paid],
    );
    if (refunded.length) {
      const rIds = refunded.map((o) => o.id);
      const rAt = refunded.map((o) => new Date(o.refundedAt.getTime() + 5000));
      await client.query(
        `UPDATE ledger_transactions x SET created_at=m.at FROM ${unnest} WHERE x.order_id=m.order_id AND x.kind='REFUND'`,
        [rIds, rAt],
      );
      await client.query(
        `UPDATE revenue_records x SET reversed_at=m.at, updated_at=m.at FROM ${unnest} WHERE x.order_id=m.order_id AND x.reversed_at IS NOT NULL`,
        [rIds, rAt],
      );
    }
    await client.query(
      "UPDATE ledger_entries e SET created_at=t.created_at FROM ledger_transactions t WHERE e.txn_id=t.id",
    );
    await client.query(
      "UPDATE payment_providers p SET created_at=o.created_at FROM finance_orders o WHERE o.payment_id=p.payment_id",
    );
    await client.query(
      "UPDATE invoices i SET created_at=o.created_at, updated_at=o.created_at + interval '2 minutes' FROM finance_orders o WHERE i.order_id=o.id",
    );
    await client.query(
      "UPDATE invoice_items it SET created_at=i.created_at FROM invoices i WHERE it.invoice_id=i.id",
    );

    // Đối soát VNPay: ghi nhận vài ngày sau cuối kỳ.
    await client.query(
      `UPDATE provider_settlements s SET created_at = LEAST(s.period_end + interval '5 days', now() - interval '1 day')`,
    );
    // Payout: yêu cầu 3–6 ngày sau sự kiện, duyệt 1–2 ngày sau, chi 1–3 ngày sau duyệt.
    const payouts = await client.query(
      "SELECT p.id, p.event_id, p.status, p.approved_at, p.paid_at, e.end_at FROM payouts p JOIN events_ref e ON e.event_id=p.event_id ORDER BY p.created_at",
    );
    const rnd = createRandom(808);
    const lastByEvent = new Map(); // payout yêu cầu lại sau khi bị từ chối: tạo sau bản cũ
    for (const p of payouts.rows) {
      const previous = lastByEvent.get(p.event_id);
      const base = previous
        ? previous + rnd.int(20, 40) * HOUR
        : p.end_at.getTime() + rnd.int(3, 6) * DAY + rnd.int(8, 17) * HOUR;
      const created = new Date(Math.min(base, plan.now - 2 * DAY));
      lastByEvent.set(p.event_id, created.getTime());
      const approved = p.approved_at
        ? new Date(Math.min(created.getTime() + rnd.int(20, 44) * HOUR, plan.now - DAY))
        : null;
      const paidAt = p.paid_at
        ? new Date(Math.min(approved.getTime() + rnd.int(18, 60) * HOUR, plan.now - 3 * HOUR))
        : null;
      await client.query(
        "UPDATE payouts SET created_at=$2::timestamptz, approved_at=$3::timestamptz, paid_at=$4::timestamptz, updated_at=COALESCE($4::timestamptz, $3::timestamptz, $2::timestamptz) WHERE id=$1",
        [p.id, created, approved, paidAt],
      );
      await client.query("UPDATE payout_items SET created_at=$2 WHERE payout_id=$1", [
        p.id,
        created,
      ]);
      p.created = created;
      p.approvedAt = approved;
      p.paidAt = paidAt;
    }
    // Bút toán của payout/đối soát: dời theo thời điểm nghiệp vụ tương ứng (order_id = id nguồn).
    await client.query(
      `UPDATE ledger_transactions t SET created_at = COALESCE(p.paid_at, p.approved_at, p.created_at)
       FROM payouts p WHERE t.order_id = p.id`,
    );
    await client.query(
      `UPDATE ledger_transactions t SET created_at = s.created_at FROM provider_settlements s WHERE t.order_id = s.id`,
    );
    await client.query(
      "UPDATE ledger_entries e SET created_at=t.created_at FROM ledger_transactions t WHERE e.txn_id=t.id",
    );
  });

  await tx("merch", async (client) => {
    await client.query("SET LOCAL session_replication_role = replica"); // stock_movements append-only
    await client.query(
      `UPDATE pickups x SET created_at=m.at, updated_at=GREATEST(x.updated_at - (now() - m.at), m.at) FROM ${unnest} WHERE x.order_id=m.order_id AND x.status<>'PICKED_UP'`,
      [ids, paid],
    );
    await client.query(
      `UPDATE pickups x SET created_at=m.at FROM ${unnest} WHERE x.order_id=m.order_id AND x.status='PICKED_UP'`,
      [ids, paid],
    );
    await client.query(
      `UPDATE stock_movements x SET created_at=m.at FROM ${unnest} WHERE x.ref_id=m.order_id`,
      [ids, paid],
    );
    await client.query(
      `UPDATE stock_reservations x SET updated_at=m.at, expires_at=m.at + interval '15 minutes' FROM ${unnest} WHERE x.order_id=m.order_id`,
      [ids, paid],
    );
  });

  // Thông báo payout của ban tổ chức: theo thời điểm payout.
  const payoutTimes = await q(
    "finance",
    "SELECT id, created_at, approved_at, paid_at, status FROM payouts",
  );
  await tx("notification", async (client) => {
    for (const p of payoutTimes) {
      await client.query(
        `UPDATE notifications n SET created_at = CASE t.code
           WHEN 'organizer-payout-paid' THEN COALESCE($4::timestamptz, $3::timestamptz, $2::timestamptz)
           WHEN 'organizer-payout-approved' THEN COALESCE($3::timestamptz, $2::timestamptz)
           ELSE $2::timestamptz + interval '20 hours' END
         FROM templates t WHERE t.id = n.template_id AND n.payload->>'payout_id' = $1::text`,
        [p.id, p.created_at, p.approved_at, p.paid_at],
      );
    }
    // "Vé đã được phát hành": ngay sau khi thanh toán.
    await client.query(
      `UPDATE notifications n SET created_at = m.at + interval '8 seconds'
       FROM templates t, ${unnest} WHERE t.id = n.template_id AND t.code = 'tickets-issued' AND n.payload->>'order_id' = m.order_id::text`,
      [ids, paid],
    );
    await client.query(
      "UPDATE delivery_logs d SET created_at = n.created_at + interval '4 seconds' FROM notifications n WHERE d.notification_id = n.id",
    );
  });
  await backdateResale(plan);
  await markNotificationsRead();
  info(
    "đã lùi thời điểm của vé, doanh thu, sổ cái, payout, đối soát, merch, resale về đúng lịch sử",
  );
}

/**
 * Giao dịch resale được tạo qua API nên mang thời điểm "vừa xong". Rải tin niêm yết trong 1–20 ngày qua và
 * dời mọi bản ghi của từng đơn resale (payment, chuyển quyền vé, escrow, sổ cái, thông báo) cùng một khoảng.
 * Đơn mua lại ở sự kiện đang diễn ra giữ nguyên: người mua vừa check-in tại cổng.
 */
async function backdateResale(plan) {
  const rnd = createRandom(4242);
  const live = new Set(plan.events.filter((e) => e.lifecycle === "LIVE").map((e) => e.id));
  const listings = await q(
    "resale",
    `SELECT l.id, l.event_id, l.status, l.created_at, o.id order_id, o.created_at order_created
     FROM listings l LEFT JOIN resale_orders o ON o.listing_id = l.id AND o.status = 'COMPLETED'
     ORDER BY l.created_at`,
  );
  const listed = { ids: [], at: [], updated: [] };
  const shift = { ids: [], secs: [] };
  for (const l of listings) {
    const isLive = live.has(l.event_id);
    const listedAt =
      plan.now - rnd.int(isLive ? 2 : 1, isLive ? 9 : 20) * DAY - rnd.int(0, 14) * HOUR;
    let updated = listedAt;
    if (l.order_id && !isLive) {
      const soldAt = Math.min(
        listedAt + rnd.int(3, 96) * HOUR + rnd.int(0, 59) * MINUTE,
        plan.now - rnd.int(40, 20 * 60) * MINUTE,
      );
      shift.ids.push(l.order_id);
      shift.secs.push((soldAt - l.order_created.getTime()) / 1000);
      updated = soldAt + 6000;
    } else if (l.order_id) {
      updated = l.order_created.getTime();
    } else if (l.status === "CANCELLED") {
      updated = Math.min(listedAt + rnd.int(6, 72) * HOUR, plan.now - HOUR);
    }
    listed.ids.push(l.id);
    listed.at.push(new Date(listedAt));
    listed.updated.push(new Date(updated));
  }

  await tx("resale", async (client) => {
    await client.query(
      `UPDATE listings l SET created_at = m.at, updated_at = m.upd
       FROM unnest($1::uuid[], $2::timestamptz[], $3::timestamptz[]) AS m(id, at, upd) WHERE l.id = m.id`,
      [listed.ids, listed.at, listed.updated],
    );
    await client.query(
      `UPDATE listing_operations o SET created_at = CASE o.kind WHEN 'CANCEL' THEN l.updated_at ELSE l.created_at END,
         updated_at = CASE o.kind WHEN 'CANCEL' THEN l.updated_at ELSE l.created_at END + interval '1 second',
         next_attempt_at = CASE o.kind WHEN 'CANCEL' THEN l.updated_at ELSE l.created_at END
       FROM listings l WHERE o.listing_id = l.id`,
    );
  });
  if (!shift.ids.length) return;
  const by = "unnest($1::uuid[], $2::float8[]) AS m(order_id, secs)";
  const d = "make_interval(secs => m.secs)";
  const args = [shift.ids, shift.secs];
  await tx("resale", async (client) => {
    await client.query(
      `UPDATE resale_orders x SET created_at = x.created_at + ${d}, updated_at = x.updated_at + ${d}, expires_at = x.expires_at + ${d} FROM ${by} WHERE x.id = m.order_id`,
      args,
    );
    await client.query(
      `UPDATE escrow_holds x SET held_at = x.held_at + ${d}, created_at = x.created_at + ${d}, updated_at = x.updated_at + ${d} FROM ${by} WHERE x.resale_order_id = m.order_id`,
      args,
    );
    await client.query(
      `UPDATE resale_disputes x SET created_at = x.created_at + ${d} + interval '26 hours', updated_at = x.updated_at + ${d} + interval '26 hours' FROM ${by} WHERE x.resale_order_id = m.order_id`,
      args,
    );
  });
  const payments = await q(
    "payment",
    "SELECT id, ref_id FROM payments WHERE purpose = 'RESALE' AND ref_id = ANY($1::uuid[])",
    [shift.ids],
  );
  const paymentSecs = new Map(shift.ids.map((id, i) => [id, shift.secs[i]]));
  const pay = [payments.map((p) => p.id), payments.map((p) => paymentSecs.get(p.ref_id))];
  const byPay = "unnest($1::uuid[], $2::float8[]) AS m(payment_id, secs)";
  await tx("payment", async (client) => {
    await client.query(
      `UPDATE payables x SET created_at = x.created_at + ${d}, updated_at = x.updated_at + ${d}, expires_at = x.expires_at + ${d} FROM ${by} WHERE x.purpose = 'RESALE' AND x.ref_id = m.order_id`,
      args,
    );
    await client.query(
      `UPDATE payments x SET created_at = x.created_at + ${d}, updated_at = x.updated_at + ${d}, paid_at = x.paid_at + ${d}, expires_at = x.expires_at + ${d} FROM ${byPay} WHERE x.id = m.payment_id`,
      pay,
    );
    await client.query(
      `UPDATE payment_transactions x SET created_at = x.created_at + ${d}, received_at = x.received_at + ${d} FROM ${byPay} WHERE x.payment_id = m.payment_id`,
      pay,
    );
  });
  await tx("ticket", async (client) => {
    await client.query("SET LOCAL session_replication_role = replica"); // ticket_transfers append-only
    await client.query(
      `UPDATE ticket_transfers x SET created_at = x.created_at + ${d} FROM ${by} WHERE x.resale_order_id = m.order_id`,
      args,
    );
    await client.query(
      "UPDATE tickets t SET updated_at = x.created_at FROM ticket_transfers x WHERE x.ticket_id = t.id AND t.status = 'ACTIVE'",
    );
  });
  await tx("finance", async (client) => {
    await client.query("SET LOCAL session_replication_role = replica");
    await client.query(
      `UPDATE resale_order_events x SET created_at = x.created_at + ${d} FROM ${by} WHERE x.resale_order_id = m.order_id`,
      args,
    );
    await client.query(
      `UPDATE ledger_transactions x SET created_at = x.created_at + ${d} FROM ${by} WHERE x.order_id = m.order_id`,
      args,
    );
    await client.query(
      `UPDATE payment_providers x SET created_at = x.created_at + ${d} FROM ${byPay} WHERE x.payment_id = m.payment_id`,
      pay,
    );
    await client.query(
      "UPDATE ledger_entries e SET created_at = t.created_at FROM ledger_transactions t WHERE e.txn_id = t.id",
    );
  });
  await tx("notification", async (client) => {
    await client.query(
      `UPDATE notifications x SET created_at = x.created_at + ${d} FROM ${by} WHERE x.payload->>'resale_order_id' = m.order_id::text`,
      args,
    );
    await client.query(
      "UPDATE delivery_logs dl SET created_at = n.created_at + interval '4 seconds' FROM notifications n WHERE dl.notification_id = n.id",
    );
  });
}

/** Thông báo trong ứng dụng: phần lớn tin cũ hơn 3 ngày đã được đọc. */
async function markNotificationsRead() {
  await q(
    "notification",
    `UPDATE notifications SET read_at = created_at + (random() * interval '30 hours')
     WHERE channel = 'INAPP' AND read_at IS NULL AND created_at < now() - interval '3 days' AND random() < 0.82`,
  );
}

export function restartBooking() {
  const result = compose("restart", "booking");
  if (result.status === 0) info("booking đã khởi động lại: ghế đã bán được nạp lại vào Redis");
  else warn("không khởi động lại được booking; chạy tay: docker compose ... restart booking");
}
