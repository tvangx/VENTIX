// Cổng soát vé cho bộ demo (ticket_db). CHỈ DÙNG CHO DEV/DEMO LOCAL.
// Vé do ticket-service phát ra chưa thuộc cổng nào nên quét luôn báo sai cổng cho tới khi ban tổ chức gán tay.
// `ensureDemoGates` tạo đủ cổng và phân công, rồi cài trigger tự gán cổng chính cho vé mới.
import { HOUR, detId, insertMany, q, tx } from "./core.mjs";

const GATE_NAMES = {
  big: ["Cổng A", "Cổng B", "Cổng C", "Cổng VIP"],
  medium: ["Cổng chính", "Cổng phụ", "Cổng VIP"],
  small: ["Cổng chính", "Cổng phụ"],
};

// Gói vé offline của một cổng tối đa 10.000 vé (TICKET_PACKAGE_MAX_TICKETS của ticket-service).
const SPREAD_ABOVE = 8000;

/** Cổng và phân công của một sự kiện theo kế hoạch (ID xác định, không dùng số ngẫu nhiên). */
export function buildGates(event, staff, now) {
  const capacity = event.classes.reduce((a, c) => a + c.capacity, 0);
  const hasVip = event.classes.some((c) => /VIP|Hạng A|Fanzone|Hàng đầu/.test(c.name));
  let names =
    capacity > 1000 ? GATE_NAMES.big : capacity > 400 ? GATE_NAMES.medium : GATE_NAMES.small;
  if (!hasVip) names = names.filter((n) => n !== "Cổng VIP");
  const createdAt = new Date(Math.min(event.startAt.getTime() - 5 * 24 * HOUR, now - HOUR));

  const rows = [];
  const assignments = [];
  const gates = names.map((name, i) => {
    const gate = {
      id: detId(`gate:${event.key}:${name}`),
      name,
      vip: name === "Cổng VIP",
      staff: staff[i % staff.length],
    };
    rows.push({
      id: gate.id,
      event_id: event.id,
      organizer_id: event.organizerId,
      name,
      version: 1,
      created_at: createdAt,
      updated_at: createdAt,
    });
    // Mỗi cổng 1–2 nhân viên.
    for (const user of new Set([staff[i % staff.length], staff[(i + 1) % staff.length]])) {
      if (user) assignments.push(assignment(rows[i], user.id, createdAt));
    }
    return gate;
  });
  return { gates, rows, assignments };
}

function assignment(gate, staffUserId, at) {
  return {
    id: detId(`assign:${gate.id}:${staffUserId}`),
    gate_id: gate.id,
    event_id: gate.event_id,
    organizer_id: gate.organizer_id,
    staff_user_id: staffUserId,
    version: 1,
    created_at: at,
    updated_at: at,
  };
}

// Cổng chính: "Cổng A" hoặc "Cổng chính", không có thì cổng thường khác, cuối cùng mới tới VIP.
// Cố ý dồn MỌI vé mới (kể cả VIP) vào cổng này để lúc demo chỉ phải nhớ một cổng.
// Chạy với quyền của role chèn vé (ticket_user, chủ các bảng của ticket_db).
const TRIGGER_SQL = `
CREATE OR REPLACE FUNCTION public.seed_demo_main_gate(p_event uuid) RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT id FROM public.gates WHERE event_id = p_event
  ORDER BY CASE name WHEN 'Cổng A' THEN 0 WHEN 'Cổng chính' THEN 1 WHEN 'Cổng VIP' THEN 3 ELSE 2 END,
    name, id
  LIMIT 1
$$;
CREATE OR REPLACE FUNCTION public.seed_demo_assign_gate() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.gate_id IS NULL THEN
    NEW.gate_id := public.seed_demo_main_gate(NEW.event_id);
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION public.seed_demo_assign_gate() IS
  'CHỈ DEV/DEMO (scripts/seed-demo): gán cổng chính cho vé mới. Không thuộc migration, không dùng cho production.';
DROP TRIGGER IF EXISTS seed_demo_assign_gate ON public.tickets;
CREATE TRIGGER seed_demo_assign_gate BEFORE INSERT ON public.tickets
  FOR EACH ROW EXECUTE FUNCTION public.seed_demo_assign_gate();
`;

/**
 * Với mọi sự kiện PUBLISHED của kế hoạch đã có trong ticket_db (và chưa bị hủy): thêm cổng, phân công
 * còn thiếu, cho staff@ trực mọi cổng của ban tổ chức mình, cài trigger và gán cổng cho vé chưa có cổng.
 */
export async function ensureDemoGates(plan) {
  const known = new Map(
    (await q("ticket", "SELECT id, organizer_id FROM ticket_events WHERE NOT cancelled")).map(
      (r) => [r.id, r.organizer_id],
    ),
  );
  const events = plan.events.filter((e) => e.status === "PUBLISHED" && known.has(e.id));
  const built = events.map((event) =>
    buildGates(
      { ...event, organizerId: known.get(event.id) },
      plan.staff.get(event.org.key) ?? [],
      plan.now,
    ),
  );
  const eventIds = events.map((e) => e.id);
  const staffId = plan.demo.staff.id;
  const staffOrg = plan.demo.staff.roles.find((r) => r.role === 3).organizerId;

  return tx("ticket", async (client) => {
    const added = { events: events.length };
    added.gates = await insertMany(
      client,
      "gates",
      built.flatMap((b) => b.rows),
      { suffix: "ON CONFLICT DO NOTHING" },
    );
    // Cổng có thể đã tồn tại với ID khác (tạo tay, assign-gate): phân công theo ID đang có trong DB.
    const { rows: gates } = await client.query(
      "SELECT id, event_id, organizer_id, name FROM gates WHERE event_id = ANY($1::uuid[])",
      [eventIds],
    );
    const idByName = new Map(gates.map((g) => [`${g.event_id}:${g.name}`, g]));
    const at = new Date(plan.now);
    const assignments = built.flatMap(({ rows, assignments }) =>
      assignments.map((a) => {
        const planned = rows.find((r) => r.id === a.gate_id);
        const gate = idByName.get(`${planned.event_id}:${planned.name}`);
        return assignment(gate, a.staff_user_id, a.created_at);
      }),
    );
    for (const gate of gates)
      if (gate.organizer_id === staffOrg) assignments.push(assignment(gate, staffId, at));
    added.assignments = await insertMany(client, "staff_assignments", assignments, {
      suffix: "ON CONFLICT DO NOTHING",
    });

    await client.query(TRIGGER_SQL);
    // Vé cũ chưa có cổng cũng vào cổng chính; riêng sự kiện quá đông (sân bóng) chia đều các cổng
    // thường để gói vé của cổng không vượt giới hạn.
    const updated = await client.query(
      `WITH spread AS (
         SELECT event_id, array_agg(id ORDER BY name, id) AS ids FROM gates
         WHERE name <> 'Cổng VIP' AND event_id IN (
           SELECT event_id FROM tickets WHERE event_id = ANY($1::uuid[]) AND status IN ('ACTIVE','FROZEN')
           GROUP BY event_id HAVING count(*) > $2)
         GROUP BY event_id)
       UPDATE tickets t SET gate_id = COALESCE(
           (SELECT s.ids[1 + mod(abs(hashtext(t.id::text)::bigint), cardinality(s.ids))::int]
            FROM spread s WHERE s.event_id = t.event_id),
           public.seed_demo_main_gate(t.event_id)),
         version = t.version + 1, updated_at = now()
       WHERE t.gate_id IS NULL AND t.status IN ('ACTIVE','FROZEN') AND t.event_id = ANY($1::uuid[])
         AND public.seed_demo_main_gate(t.event_id) IS NOT NULL`,
      [eventIds, SPREAD_ABOVE],
    );
    added.tickets = updated.rowCount;
    // Vé Sóng Âm có sẵn của buyer@ cũng vào cổng chính: soát thử được ngay, không phải mua vé mới.
    await client.query(
      `UPDATE tickets SET gate_id = public.seed_demo_main_gate(event_id), version = version + 1
       WHERE owner_user_id = $1 AND status = 'ACTIVE' AND event_id = ANY($2::uuid[])`,
      [plan.demo.buyer.id, events.filter((e) => known.get(e.id) === staffOrg).map((e) => e.id)],
    );
    return added;
  });
}

/**
 * Câu gợi ý "mua vé sự kiện nào, soát ở cổng nào": sự kiện của staff@ còn lâu mới diễn, đang mở bán,
 * không hàng chờ, ưu tiên có sơ đồ ghế và còn nhiều chỗ.
 */
export async function demoScanHint(plan) {
  const staffOrg = plan.demo.staff.roles.find((r) => r.role === 3).organizerId;
  const event = plan.events
    .filter(
      (e) =>
        e.organizerId === staffOrg &&
        e.status === "PUBLISHED" &&
        e.lifecycle === "UPCOMING" &&
        e.saleOpen.getTime() <= plan.now &&
        e.saleClose.getTime() > plan.now &&
        !e.phase.queueEnabled,
    )
    .sort((a, b) => Boolean(b.seatMap) - Boolean(a.seatMap) || a.spec.sold - b.spec.sold)[0];
  if (!event) return null;
  const [gate] = await q(
    "ticket",
    "SELECT name FROM gates WHERE id = public.seed_demo_main_gate($1::uuid)",
    [event.id],
  );
  if (!gate) return null;
  return `Demo soát vé: mua vé «${event.title}», đăng nhập ${plan.demo.staff.email}, chọn cổng «${gate.name}» của sự kiện đó.`;
}
