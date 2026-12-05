import { randomUUID } from "node:crypto";
import request from "supertest";
import { newMessage } from "@ticketing/event-contracts";
import { fixture } from "../support/finance";

type Fixture = Awaited<ReturnType<typeof fixture>>;

describe("Issue #152 daily-sales và orders của ban tổ chức (PostgreSQL thật)", () => {
  let f: Fixture;
  beforeAll(async () => {
    f = await fixture(true);
  });
  afterAll(async () => {
    await f?.close();
  });

  // Cho phép viết get(...).expect(status) dù token được ký bất đồng bộ.
  const get = (path: string, roles?: string[], organizer?: string) => ({
    expect: async (status: number) => {
      const req = request(f.app.getHttpServer()).get(path);
      const res = await (roles
        ? req.set("Authorization", `Bearer ${await f.token(roles, organizer)}`)
        : req);
      expect(res.status).toBe(status);
      return res;
    },
  });
  // Đơn chỉ có vé GA của hạng vé đã seed, để ghép nhiều đơn vào cùng một event.
  const ticketOrder = (s: Awaited<ReturnType<Fixture["seed"]>>, quantity: number) =>
    newMessage("OrderConfirmed", {
      order_id: randomUUID(),
      user_id: randomUUID(),
      event_id: s.event,
      payment_id: randomUUID(),
      items: [
        {
          order_item_id: randomUUID(),
          item_type: "TICKET_GA",
          ref_id: s.ticketClass,
          quantity,
          unit_price_vnd: 110,
        },
      ],
      ticket_amount_vnd: 110 * quantity,
      merch_amount_vnd: 0,
      total_amount_vnd: 110 * quantity,
      confirmed_at: "2026-11-10T00:00:00.000Z",
    });
  const setCreatedAt = (orderId: string, at: string) =>
    f.repo.pool.query("UPDATE revenue_records SET created_at=$2::timestamptz WHERE order_id=$1", [
      orderId,
      at,
    ]);
  const daily = (event: string) => `/v1/organizer/events/${event}/daily-sales`;
  const orders = (event: string, query = "") => `/v1/organizer/events/${event}/orders${query}`;

  it("event chưa có đơn trả danh sách rỗng", async () => {
    const s = await f.seed();
    const d = await get(daily(s.event), ["ORGANIZER"], s.organizer).expect(200);
    expect(d.body).toEqual({ event_id: s.event, time_zone: "Asia/Ho_Chi_Minh", days: [] });
    const o = await get(orders(s.event), ["ORGANIZER"], s.organizer).expect(200);
    expect(o.body).toEqual({ event_id: s.event, orders: [] });
  });

  it("đơn mới xuất hiện ở cả hai API; merch chỉ vào đơn, không vào vé bán; không lộ người mua", async () => {
    const s = await f.seed();
    await f.deliver(s.order);
    const d = await get(daily(s.event), ["ORGANIZER"], s.organizer).expect(200);
    expect(d.body.days).toHaveLength(1);
    expect(d.body.days[0]).toMatchObject({ sold: 1, revenue_vnd: "110" });
    expect(d.body.days[0].date).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const o = await get(orders(s.event), ["ADMIN"]).expect(200);
    expect(o.body.orders).toHaveLength(1);
    const [row] = o.body.orders;
    expect(row).toMatchObject({
      order_id: s.order.data.order_id,
      total_vnd: "220",
      refunded: false,
    });
    expect(Date.parse(row.created_at)).not.toBeNaN();
    expect(row.items).toEqual([
      { item_type: "TICKET_GA", ticket_class_id: s.ticketClass, quantity: 1, unit_price_vnd: 110 },
      { item_type: "MERCH", ticket_class_id: null, quantity: 2, unit_price_vnd: 55 },
    ]);
    const text = JSON.stringify(o.body);
    expect(text).not.toContain(s.order.data.user_id);
    expect(text).not.toContain("user_id");
    expect(text).not.toContain("ref_id");

    // Đơn thứ hai cùng event cộng dồn vào ngày và lên đầu danh sách.
    const second = ticketOrder(s, 3);
    await f.deliver(second);
    const d2 = await get(daily(s.event), ["ORGANIZER"], s.organizer).expect(200);
    expect(d2.body.days).toEqual([{ date: d.body.days[0].date, sold: 4, revenue_vnd: "440" }]);
    const o2 = await get(orders(s.event), ["ORGANIZER"], s.organizer).expect(200);
    expect(o2.body.orders.map((x: { order_id: string }) => x.order_id)).toEqual(
      expect.arrayContaining([s.order.data.order_id, second.data.order_id]),
    );
    expect(o2.body.orders).toHaveLength(2);
  });

  it("hoàn tiền: daily-sales bỏ đơn đó, orders vẫn liệt kê với refunded=true", async () => {
    const s = await f.seed();
    const keep = ticketOrder(s, 2);
    await f.deliver(s.order);
    await f.deliver(keep);
    await f.deliver(s.refund());
    const d = await get(daily(s.event), ["ORGANIZER"], s.organizer).expect(200);
    expect(
      d.body.days.map((x: { sold: number; revenue_vnd: string }) => [x.sold, x.revenue_vnd]),
    ).toEqual([[2, "220"]]);
    const o = await get(orders(s.event), ["ORGANIZER"], s.organizer).expect(200);
    const byId = Object.fromEntries(
      o.body.orders.map((x: { order_id: string; refunded: boolean }) => [x.order_id, x.refunded]),
    );
    expect(byId).toEqual({ [s.order.data.order_id]: true, [keep.data.order_id]: false });
  });

  it("ngày tính theo giờ Việt Nam: 16:59:59Z và 17:00:00Z rơi vào hai ngày khác nhau", async () => {
    const s = await f.seed();
    const a = ticketOrder(s, 1), // 23:59:59 ngày 4 theo VN
      b = ticketOrder(s, 2), // 00:00:00 ngày 5 theo VN
      c = ticketOrder(s, 4); // 14:00 ngày 5 theo VN, cùng ngày với b
    for (const m of [a, b, c]) await f.deliver(m);
    await setCreatedAt(a.data.order_id, "2026-12-04T16:59:59Z");
    await setCreatedAt(b.data.order_id, "2026-12-04T17:00:00Z");
    await setCreatedAt(c.data.order_id, "2026-12-05T07:00:00Z");
    const d = await get(daily(s.event), ["ORGANIZER"], s.organizer).expect(200);
    expect(d.body.days).toEqual([
      { date: "2026-12-04", sold: 1, revenue_vnd: "110" },
      { date: "2026-12-05", sold: 6, revenue_vnd: "660" },
    ]);
  });

  it("orders: mới nhất trước, limit cắt đúng, mặc định 20", async () => {
    const s = await f.seed();
    const msgs = Array.from({ length: 22 }, (_, i) => ticketOrder(s, i + 1));
    for (const m of msgs) await f.deliver(m);
    for (const [i, m] of msgs.entries())
      await setCreatedAt(m.data.order_id, new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString());
    const newest = msgs
      .slice()
      .reverse()
      .map((m) => m.data.order_id);
    const two = await get(orders(s.event, "?limit=2"), ["ORGANIZER"], s.organizer).expect(200);
    expect(two.body.orders.map((x: { order_id: string }) => x.order_id)).toEqual(
      newest.slice(0, 2),
    );
    const dflt = await get(orders(s.event), ["ORGANIZER"], s.organizer).expect(200);
    expect(dflt.body.orders.map((x: { order_id: string }) => x.order_id)).toEqual(
      newest.slice(0, 20),
    );
    const all = await get(orders(s.event, "?limit=200"), ["ORGANIZER"], s.organizer).expect(200);
    expect(all.body.orders).toHaveLength(22);
  });

  it.each(["0", "201", "-1", "abc", "1.5", ""])(
    "limit=%p bị từ chối INVALID_LIMIT (400)",
    async (limit) => {
      const s = await f.seed();
      const res = await get(orders(s.event, `?limit=${limit}`), ["ORGANIZER"], s.organizer).expect(
        400,
      );
      expect(res.body.code).toBe("INVALID_LIMIT");
    },
  );

  it.each([
    ["daily-sales", daily],
    ["orders", (e: string) => orders(e)],
  ])(
    "%s: quyền giống /stats (401, 403 khác organizer, 403 role USER, 404, 400)",
    async (_n, path) => {
      const s = await f.seed();
      await f.deliver(s.order);
      await get(path(s.event)).expect(401);
      await get(path(s.event), ["ORGANIZER"], randomUUID()).expect(403);
      await get(path(s.event), ["ORGANIZER"]).expect(403); // JWT không có organizer_id
      await get(path(s.event), ["USER"]).expect(403);
      await get(path(s.event), ["ORGANIZER"], s.organizer).expect(200);
      await get(path(s.event), ["ADMIN"]).expect(200);
      await get(path(randomUUID()), ["ADMIN"]).expect(404);
      await get(path("not-a-uuid"), ["ADMIN"]).expect(400);
    },
  );

  it("organizer khác không thấy đơn của event mình dù cùng hệ thống có nhiều event", async () => {
    const a = await f.seed(),
      b = await f.seed();
    await f.deliver(a.order);
    await f.deliver(b.order);
    const o = await get(orders(a.event), ["ORGANIZER"], a.organizer).expect(200);
    expect(o.body.orders.map((x: { order_id: string }) => x.order_id)).toEqual([
      a.order.data.order_id,
    ]);
    const d = await get(daily(b.event), ["ORGANIZER"], b.organizer).expect(200);
    expect(d.body.days).toHaveLength(1);
    await get(orders(b.event), ["ORGANIZER"], a.organizer).expect(403);
  });
});
