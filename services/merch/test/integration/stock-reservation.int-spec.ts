import { randomUUID } from "node:crypto";
import { testDatabase } from "../helpers/database";
import { stockFixture } from "../helpers/stock";

describe("stock reservation by order events (integration)", () => {
  let db: Awaited<ReturnType<typeof testDatabase>>;
  let shop: ReturnType<typeof stockFixture>;
  beforeAll(async () => {
    db = await testDatabase();
    shop = stockFixture(db.pool);
  });
  afterAll(() => db?.close());

  it("reserves on OrderCreated and takes stock on OrderConfirmed, once each", async () => {
    const [sku, order] = [await shop.sku(10), randomUUID()];
    await shop.created(order, [[sku, 3]]);
    await shop.created(order, [[sku, 3]]);
    expect(await shop.stock(sku)).toEqual({ on_hand: 10, reserved: 3 });

    await shop.confirmed(order, [[sku, 3]]);
    await shop.confirmed(order, [[sku, 3]]);
    await shop.cancelled(order);
    expect(await shop.stock(sku)).toEqual({ on_hand: 7, reserved: 0 });
    expect(await shop.events(order)).toEqual([
      {
        type: "StockReserved",
        data: { order_id: order, reservations: [{ sku_id: sku, quantity: 3 }] },
      },
      { type: "StockCommitted", data: { order_id: order } },
    ]);
    const ledger = await db.pool.query(
      "SELECT delta, reason, ref_id FROM stock_movements WHERE sku_id = $1",
      [sku],
    );
    expect(ledger.rows).toEqual([{ delta: -3, reason: "SALE", ref_id: order }]);
  });

  it("rejects the whole order when one SKU is short", async () => {
    const [plenty, short, order] = [await shop.sku(10), await shop.sku(1), randomUUID()];
    await shop.created(order, [
      [plenty, 2],
      [short, 2],
    ]);
    expect(await shop.stock(plenty)).toEqual({ on_hand: 10, reserved: 0 });
    expect(await shop.events(order)).toEqual([
      {
        type: "StockRejected",
        data: { order_id: order, sku_id: short, reason: "OUT_OF_STOCK" },
      },
    ]);
  });

  it.each(["expired", "cancelled"] as const)("releases stock when the order is %s", async (end) => {
    const [sku, order] = [await shop.sku(5), randomUUID()];
    await shop.created(order, [[sku, 5]]);
    await shop[end](order);
    await shop[end](order);
    expect(await shop.stock(sku)).toEqual({ on_hand: 5, reserved: 0 });
    await expect(shop.confirmed(order, [[sku, 5]])).rejects.toThrow("no reserved stock");
  });

  it("ignores orders without merch and orders already expired", async () => {
    const [sku, ticketsOnly, late] = [await shop.sku(5), randomUUID(), randomUUID()];
    await shop.created(ticketsOnly, []);
    await shop.created(late, [[sku, 1]], -1000);
    expect(await shop.stock(sku)).toEqual({ on_hand: 5, reserved: 0 });
    expect([...(await shop.events(ticketsOnly)), ...(await shop.events(late))]).toEqual([]);
  });
});
