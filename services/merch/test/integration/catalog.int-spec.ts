import { randomUUID } from "node:crypto";
import { CATEGORY, PRODUCTS, merchApp, type MerchApp } from "../helpers/merch-app";

describe("merch catalog (integration)", () => {
  let app: MerchApp;
  beforeAll(async () => {
    app = await merchApp();
  });
  afterAll(() => app?.close());

  it("lists the seeded categories", async () => {
    const { get } = await app.organizer();
    const res = await get("/v1/organizer/categories").expect(200);
    expect(res.body).toContainEqual({ id: CATEGORY, name: "Áo thun" });
    expect(res.body).toHaveLength(3);
  });

  it("requires a token, the ORGANIZER role and a tenant", async () => {
    await app.http.get(PRODUCTS).expect(401);
    const user = await app.token(randomUUID(), ["USER"]);
    await app.http.get(PRODUCTS).set("Authorization", `Bearer ${user}`).expect(403);
    const noTenant = await app.token();
    const res = await app.http.get(PRODUCTS).set("Authorization", `Bearer ${noTenant}`).expect(403);
    expect(res.body.code).toBe("TENANT_MISMATCH");
  });

  describe("products", () => {
    it("creates, reads, lists by event, updates and deletes", async () => {
      const { eventId, organizerId, get, send, product } = await app.organizer();
      const created = await product({ description: "Cotton" });
      expect(created).toMatchObject({
        organizer_id: organizerId,
        event_id: eventId,
        description: "Cotton",
        status: "ACTIVE",
        image_url: null,
        version: 0,
      });
      const path = `${PRODUCTS}/${created.id}`;
      expect((await get(path).expect(200)).body).toEqual(created);
      expect((await get(`${PRODUCTS}?event_id=${eventId}`)).body.items).toHaveLength(1);
      expect((await get(`${PRODUCTS}?event_id=${randomUUID()}`)).body.items).toHaveLength(0);

      const updated = await send("patch", path, { status: "INACTIVE", version: 0 }).expect(200);
      expect(updated.body).toMatchObject({ status: "INACTIVE", name: "Áo thun", version: 1 });
      const stale = await send("patch", path, { name: "Cũ", version: 0 }).expect(409);
      expect(stale.body.code).toBe("VERSION_CONFLICT");

      await send("delete", `${path}?version=0`).expect(409);
      await send("delete", `${path}?version=1`).expect(204);
      await get(path).expect(404);
    });

    it("pages with a cursor", async () => {
      const { get, product } = await app.organizer();
      const ids = [(await product()).id, (await product()).id, (await product()).id].sort();
      const first = (await get(`${PRODUCTS}?limit=2`).expect(200)).body;
      expect(first.items.map((p: { id: string }) => p.id)).toEqual(ids.slice(0, 2));
      const rest = (await get(`${PRODUCTS}?limit=2&cursor=${first.next_cursor}`)).body;
      expect(rest.items.map((p: { id: string }) => p.id)).toEqual(ids.slice(2));
      expect(rest.next_cursor).toBeNull();
    });

    it("rejects an event of another organizer and reports event-service outages", async () => {
      const mine = await app.organizer();
      const other = await app.organizer();
      const body = { event_id: other.eventId, category_id: CATEGORY, name: "X" };
      const foreign = await mine.send("post", PRODUCTS, body).expect(404);
      expect(foreign.body.code).toBe("EVENT_NOT_FOUND");

      app.events.state.status = 500;
      try {
        const down = await mine
          .send("post", PRODUCTS, { ...body, event_id: mine.eventId })
          .expect(503);
        expect(down.body.code).toBe("EVENT_UNAVAILABLE");
      } finally {
        app.events.state.status = null;
      }
    });

    it("rejects invalid input", async () => {
      const { eventId, send, product } = await app.organizer();
      const base = { event_id: eventId, category_id: CATEGORY, name: "X" };
      const category = await send("post", PRODUCTS, { ...base, category_id: randomUUID() });
      expect([category.status, category.body.code]).toEqual([400, "INVALID_CATEGORY"]);
      await send("post", PRODUCTS, { ...base, name: " " }).expect(400);
      await send("post", PRODUCTS, { ...base, status: null }).expect(400);
      await send("post", PRODUCTS, { ...base, organizer_id: randomUUID() }).expect(400);
      const { id } = await product();
      const empty = await send("patch", `${PRODUCTS}/${id}`, { version: 0 }).expect(400);
      expect(empty.body.code).toBe("EMPTY_PATCH");
      await send("patch", `${PRODUCTS}/${id}`, { version: 0, event_id: eventId }).expect(400);
    });

    it("hides resources of other tenants", async () => {
      const owner = await app.organizer();
      const other = await app.organizer();
      const { id } = await owner.product();
      const sku = await owner.sku(id);
      const path = `${PRODUCTS}/${id}`;
      await other.get(path).expect(404);
      await other.send("patch", path, { name: "Hack", version: 0 }).expect(404);
      await other.send("delete", `${path}?version=0`).expect(404);
      await other.get(`${path}/skus`).expect(404);
      await other.get(`${path}/skus/${sku.id}`).expect(404);
      await other.send("patch", `${path}/skus/${sku.id}`, { price_vnd: 1, version: 0 }).expect(404);
      await other.send("delete", `${path}/skus/${sku.id}?version=0`).expect(404);
      await other
        .send("post", `${path}/skus/${sku.id}/stock-adjustments`, { delta: 1, reason: "RESTOCK" })
        .expect(404);
    });

    it("replays the same idempotency key and rejects a different payload", async () => {
      const { eventId, get, send } = await app.organizer();
      const key = randomUUID();
      const body = { event_id: eventId, category_id: CATEGORY, name: "Một lần" };
      const first = await send("post", PRODUCTS, body, key).expect(201);
      const replay = await send("post", PRODUCTS, body, key).expect(201);
      expect(replay.body).toEqual(first.body);
      expect((await get(PRODUCTS)).body.items).toHaveLength(1);
      const reused = await send("post", PRODUCTS, { ...body, name: "Khác" }, key).expect(409);
      expect(reused.body.code).toBe("IDEMPOTENCY_KEY_REUSED");
      const invalid = await send("post", PRODUCTS, body, "abc").expect(400);
      expect(invalid.body.code).toBe("INVALID_IDEMPOTENCY_KEY");
    });
  });

  describe("SKUs and inventory", () => {
    it("creates with initial stock, updates and lists", async () => {
      const { get, send, product, sku } = await app.organizer();
      const { id } = await product();
      const created = await sku(id);
      expect(created).toMatchObject({
        product_id: id,
        attributes: { size: "M" },
        price_vnd: 250_000,
        on_hand: 10,
        reserved: 0,
        available: 10,
        low_stock_threshold: 2,
      });
      const path = `${PRODUCTS}/${id}/skus/${created.id}`;
      const updated = await send("patch", path, {
        price_vnd: 300_000,
        attributes: { size: "L", color: "đen" },
        low_stock_threshold: 5,
        version: 0,
      }).expect(200);
      expect(updated.body).toMatchObject({
        price_vnd: 300_000,
        attributes: { size: "L", color: "đen" },
        low_stock_threshold: 5,
        on_hand: 10,
        version: 1,
      });
      expect((await get(path)).body).toEqual(updated.body);
      expect((await get(`${PRODUCTS}/${id}/skus`)).body.items).toEqual([updated.body]);
      await send("patch", path, { price_vnd: 1, version: 0 }).expect(409);
      await send("patch", path, { on_hand: 99, version: 1 }).expect(400);
    });

    it("rejects duplicate codes and malformed fields", async () => {
      const { send, product, sku } = await app.organizer();
      const { id } = await product();
      const existing = await sku(id);
      const valid = {
        sku_code: "VALID-1",
        attributes: {},
        price_vnd: 0,
        on_hand: 0,
        low_stock_threshold: 0,
      };
      const path = `${PRODUCTS}/${id}/skus`;
      const duplicate = await send("post", path, { ...valid, sku_code: existing.sku_code });
      expect([duplicate.status, duplicate.body.code]).toEqual([409, "RESOURCE_CONFLICT"]);
      for (const bad of [
        { sku_code: "lower" },
        { price_vnd: -1 },
        { price_vnd: 1.5 },
        { on_hand: -1 },
        { attributes: { size: 1 } },
        { attributes: ["M"] },
        { attributes: null },
      ]) {
        await send("post", path, { ...valid, ...bad }).expect(400);
      }
    });

    it("adjusts stock with a ledger row, never below reserved", async () => {
      const { send, product, sku } = await app.organizer();
      const { id } = await product();
      const created = await sku(id);
      const path = `${PRODUCTS}/${id}/skus/${created.id}/stock-adjustments`;
      const key = randomUUID();
      const restock = { delta: 5, reason: "RESTOCK" };
      expect((await send("post", path, restock, key).expect(200)).body.on_hand).toBe(15);
      expect((await send("post", path, restock, key).expect(200)).body.on_hand).toBe(15);

      await app.db.pool.query("UPDATE inventory SET reserved = 4 WHERE sku_id = $1", [created.id]);
      const tooLow = await send("post", path, { delta: -12, reason: "DAMAGED" }).expect(409);
      expect(tooLow.body.code).toBe("STOCK_OUT_OF_RANGE");
      const exact = await send("post", path, { delta: -11, reason: "DAMAGED" }).expect(200);
      expect(exact.body).toMatchObject({ on_hand: 4, reserved: 4, available: 0 });
      await send("post", path, { delta: 2147483647, reason: "RESTOCK" }).expect(409);
      await send("post", path, { delta: 0, reason: "RESTOCK" }).expect(400);
      await send("post", path, { delta: 1, reason: "INITIAL" }).expect(400);

      const ledger = await app.db.pool.query(
        "SELECT delta, reason FROM stock_movements WHERE sku_id = $1 ORDER BY created_at",
        [created.id],
      );
      expect(ledger.rows).toEqual([
        { delta: 10, reason: "INITIAL" },
        { delta: 5, reason: "RESTOCK" },
        { delta: -11, reason: "DAMAGED" },
      ]);
    });

    it("deletes only SKUs without stock history and products without SKUs", async () => {
      const { send, product, sku } = await app.organizer();
      const { id } = await product();
      const used = await sku(id);
      const unused = await sku(id, { on_hand: 0 });
      const blocked = await send("delete", `${PRODUCTS}/${id}/skus/${used.id}?version=0`);
      expect([blocked.status, blocked.body.code]).toEqual([409, "RESOURCE_IN_USE"]);
      await send("delete", `${PRODUCTS}/${id}/skus/${unused.id}?version=0`).expect(204);
      const product409 = await send("delete", `${PRODUCTS}/${id}?version=0`).expect(409);
      expect(product409.body.code).toBe("RESOURCE_IN_USE");
    });
  });

  describe("database constraints", () => {
    it("blocks overselling, duplicate reservations and ledger edits", async () => {
      const { product, sku } = await app.organizer();
      const { id } = await sku((await product()).id);
      const query = (sql: string, values: unknown[] = [id]) => app.db.pool.query(sql, values);
      await expect(query("UPDATE inventory SET reserved = 11 WHERE sku_id = $1")).rejects.toThrow(
        /inventory_stock_check/,
      );
      const reserve = `INSERT INTO stock_reservations (id, order_id, sku_id, quantity, expires_at, updated_at)
        VALUES ($1, $2, $3, 1, now(), now())`;
      const order = randomUUID();
      await query(reserve, [randomUUID(), order, id]);
      await expect(query(reserve, [randomUUID(), order, id])).rejects.toThrow(/order_id_sku_id/);
      await expect(query("UPDATE stock_movements SET delta = 1 WHERE sku_id = $1")).rejects.toThrow(
        /append-only/,
      );
      await expect(query("DELETE FROM stock_movements WHERE sku_id = $1")).rejects.toThrow(
        /append-only/,
      );
    });
  });
});
