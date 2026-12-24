// Vận hành ngày diễn (ticket_db, merch_db): cổng soát vé, phân công nhân viên, gán vé vào cổng,
// lịch sử check-in (sự kiện đã diễn ra / đang diễn ra) và lịch sử nhận merch.
// Ghi thẳng DB (script dev): API check-in chỉ nhận mã TOTP hiện tại nên không dựng được lịch sử quá khứ.
import { HOUR, MINUTE, createRandom, detId, info, insertMany, q, tx } from "../lib/core.mjs";
import { buildGates, ensureDemoGates } from "../lib/demo-gates.mjs";

export async function seedOperations(plan) {
  const rnd = createRandom(4242);
  const now = plan.now;
  const events = plan.events.filter(
    (e) =>
      e.status === "PUBLISHED" &&
      (e.lifecycle !== "UPCOMING" || e.startAt.getTime() - now < 21 * 24 * HOUR),
  );

  const gates = [];
  const assignments = [];
  for (const event of events) {
    const built = buildGates(event, plan.staff.get(event.org.key) ?? [], now);
    event.gates = built.gates;
    gates.push(...built.rows);
    assignments.push(...built.assignments);
  }

  // Vé đã phát (ID do ticket-service sinh) → gán cổng theo hạng vé, check-in.
  const tickets = await q(
    "ticket",
    "SELECT id, event_id, ref_id, seat_id, order_id, status FROM tickets WHERE status='ACTIVE' ORDER BY id",
  );
  const classOfTicket = new Map();
  for (const order of plan.orders)
    for (const item of order.items)
      if (item.type !== "MERCH") classOfTicket.set(`${order.id}:${item.refId}`, item.classId);
  const byEvent = new Map();
  for (const t of tickets) {
    if (!byEvent.has(t.event_id)) byEvent.set(t.event_id, []);
    byEvent.get(t.event_id).push(t);
  }

  const gateUpdates = [];
  const checkins = [];
  let accepted = 0;
  for (const event of events) {
    const list = byEvent.get(event.id) ?? [];
    const regular = event.gates.filter((g) => !g.vip);
    const vipGate = event.gates.find((g) => g.vip);
    let rate = 0;
    let from = event.startAt.getTime() - 75 * MINUTE;
    let to = event.startAt.getTime() + 50 * MINUTE;
    if (event.lifecycle === "ENDED") rate = 0.9 + rnd.next() * 0.07;
    if (event.lifecycle === "LIVE") {
      const elapsed =
        (now - event.startAt.getTime()) / (event.endAt.getTime() - event.startAt.getTime());
      rate = Math.min(0.85, 0.15 + elapsed * 0.8);
      from = event.startAt.getTime();
      to = now - 10 * MINUTE;
    }
    for (const t of list) {
      const cls =
        event.classes.find((c) => c.id === classOfTicket.get(`${t.order_id}:${t.ref_id}`)) ??
        event.classes.find((c) => c.id === t.ref_id);
      const isVip = cls && /VIP|Hạng A|Fanzone|Hàng đầu/.test(cls.name);
      const gate =
        isVip && vipGate ? vipGate : (regular[rnd.int(0, regular.length - 1)] ?? event.gates[0]);
      const checkedIn = rnd.chance(rate);
      gateUpdates.push([t.id, gate.id, checkedIn]);
      if (!checkedIn) continue;
      accepted++;
      const scannedAt = new Date(from + Math.pow(rnd.next(), 0.8) * (to - from));
      const base = {
        ticket_id: t.id,
        scanned_ticket_id: t.id,
        gate_id: gate.id,
        event_id: event.id,
        organizer_id: event.organizerId,
        staff_user_id: gate.staff.id,
        offline: false,
      };
      checkins.push({
        id: detId(`scan:${t.id}`),
        ...base,
        result: "ACCEPTED",
        scanned_at: scannedAt,
        created_at: scannedAt,
      });
      // Quét lại (khách quay lại cổng / chụp màn hình gửi người khác).
      if (rnd.chance(0.015)) {
        const again = new Date(scannedAt.getTime() + rnd.int(3, 90) * MINUTE);
        checkins.push({
          id: detId(`scan2:${t.id}`),
          ...base,
          result: "DUPLICATE",
          scanned_at: again,
          created_at: again,
        });
      }
      if (rnd.chance(0.006) && event.gates.length > 1) {
        const other = event.gates.find((g) => g !== gate);
        const at = new Date(scannedAt.getTime() - rnd.int(1, 5) * MINUTE);
        checkins.push({
          id: detId(`scan0:${t.id}`),
          ...base,
          gate_id: other.id,
          staff_user_id: other.staff.id,
          result: "WRONG_GATE",
          scanned_at: at,
          created_at: at,
        });
      }
    }
    // Mã QR không hợp lệ (ảnh chụp mờ, vé giả).
    const invalid = Math.round(list.length * 0.004);
    for (let i = 0; i < invalid && event.lifecycle !== "UPCOMING"; i++) {
      const gate = event.gates[rnd.int(0, event.gates.length - 1)];
      const at = new Date(from + rnd.next() * (to - from));
      checkins.push({
        id: detId(`scan-invalid:${event.key}:${i}`),
        ticket_id: null,
        scanned_ticket_id: detId(`fake-ticket:${event.key}:${i}`),
        gate_id: gate.id,
        event_id: event.id,
        organizer_id: event.organizerId,
        staff_user_id: gate.staff.id,
        offline: false,
        result: "INVALID",
        scanned_at: at,
        created_at: at,
      });
    }
  }

  await tx("ticket", async (client) => {
    await insertMany(client, "gates", gates);
    await insertMany(client, "staff_assignments", assignments);
    for (let i = 0; i < gateUpdates.length; i += 1000) {
      const part = gateUpdates.slice(i, i + 1000);
      await client.query(
        `UPDATE tickets t SET gate_id = u.gate_id,
           status = CASE WHEN u.checked THEN 'CHECKED_IN' ELSE t.status END,
           version = t.version + CASE WHEN u.checked THEN 2 ELSE 1 END
         FROM unnest($1::uuid[], $2::uuid[], $3::bool[]) AS u(id, gate_id, checked)
         WHERE t.id = u.id AND t.status = 'ACTIVE'`,
        [part.map((x) => x[0]), part.map((x) => x[1]), part.map((x) => x[2])],
      );
    }
    await insertMany(client, "checkin_logs", checkins);
  });
  info(
    `${gates.length} cổng, ${assignments.length} phân công nhân viên, ${accepted} lượt check-in (${checkins.length} lượt quét)`,
  );

  // Nhận merch tại sự kiện đã/đang diễn ra.
  const pickups = await q(
    "merch",
    "SELECT p.id, p.event_id FROM pickups p WHERE p.status='PENDING'",
  );
  const eventById = new Map(plan.events.map((e) => [e.id, e]));
  const picked = [];
  for (const p of pickups) {
    const event = eventById.get(p.event_id);
    if (!event || event.lifecycle === "UPCOMING" || !event.gates.length) continue;
    const rate = event.lifecycle === "ENDED" ? 0.93 : 0.45;
    if (!rnd.chance(rate)) continue;
    const at = new Date(
      event.lifecycle === "ENDED"
        ? event.startAt.getTime() - 60 * MINUTE + rnd.next() * 3 * HOUR
        : event.startAt.getTime() + rnd.next() * (now - event.startAt.getTime() - 15 * MINUTE),
    );
    picked.push([p.id, at, event.gates[0].staff.id]);
  }
  await tx("merch", async (client) => {
    for (let i = 0; i < picked.length; i += 1000) {
      const part = picked.slice(i, i + 1000);
      await client.query(
        `UPDATE pickups p SET status='PICKED_UP', picked_up_at=u.at, picked_up_by=u.staff, handover_key=gen_random_uuid(), updated_at=u.at
         FROM unnest($1::uuid[], $2::timestamptz[], $3::uuid[]) AS u(id, at, staff) WHERE p.id=u.id AND p.status='PENDING'`,
        [part.map((x) => x[0]), part.map((x) => x[1]), part.map((x) => x[2])],
      );
    }
  });
  info(`${picked.length}/${pickups.length} đơn merch đã nhận hàng tại quầy`);

  // Sau cùng (không dùng `rnd` nên số liệu ở trên giữ nguyên): cổng cho sự kiện còn xa, staff@ ở mọi
  // cổng của Sóng Âm, trigger gán cổng cho vé mua sau khi seed.
  const added = await ensureDemoGates(plan);
  info(
    `demo soát vé: thêm ${added.gates} cổng, ${added.assignments} phân công, gán cổng cho ${added.tickets} vé; vé mua mới vào cổng chính`,
  );
}
