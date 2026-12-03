import { randomUUID } from "node:crypto";
import { PRODUCTS, merchApp, type MerchApp } from "../helpers/merch-app";

describe("stock adjustments (concurrency)", () => {
  let app: MerchApp;
  beforeAll(async () => {
    app = await merchApp();
  });
  afterAll(() => app?.close());

  async function setup(onHand: number) {
    const { send, get, product, sku } = await app.organizer();
    const { id } = await product();
    const created = await sku(id, { on_hand: onHand });
    const path = `${PRODUCTS}/${id}/skus/${created.id}`;
    const adjust = (delta: number, key?: string) =>
      send("post", `${path}/stock-adjustments`, { delta, reason: "CORRECTION" }, key);
    const stock = async () => (await get(path)).body.on_hand as number;
    return { skuId: created.id, adjust, stock };
  }

  it("50 parallel decrements on 20 items: exactly 20 succeed", async () => {
    const { skuId, adjust, stock } = await setup(20);
    const results = await Promise.all(Array.from({ length: 50 }, () => adjust(-1)));
    const statuses = results.map((res) => res.status);
    expect(statuses.filter((status) => status === 200)).toHaveLength(20);
    expect(statuses.filter((status) => status === 409)).toHaveLength(30);
    expect(await stock()).toBe(0);
    const ledger = await app.db.pool.query(
      "SELECT sum(delta)::int AS total, count(*)::int AS rows FROM stock_movements WHERE sku_id = $1",
      [skuId],
    );
    expect(ledger.rows[0]).toEqual({ total: 0, rows: 21 });
  });

  it("50 parallel requests with one idempotency key apply once", async () => {
    const { adjust, stock } = await setup(0);
    const key = randomUUID();
    const results = await Promise.all(Array.from({ length: 50 }, () => adjust(5, key)));
    expect(results.every((res) => res.status === 200 && res.body.on_hand === 5)).toBe(true);
    expect(await stock()).toBe(5);
  });
});
