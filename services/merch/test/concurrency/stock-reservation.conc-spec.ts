import { randomUUID } from "node:crypto";
import { testDatabase } from "../helpers/database";
import { stockFixture } from "../helpers/stock";

describe("stock reservation (concurrency)", () => {
  let db: Awaited<ReturnType<typeof testDatabase>>;
  let shop: ReturnType<typeof stockFixture>;
  beforeAll(async () => {
    db = await testDatabase();
    shop = stockFixture(db.pool);
  });
  afterAll(() => db?.close());

  it("60 orders for 20 sets: 20 reserved, then confirm and expire race without drift", async () => {
    const [a, b] = [await shop.sku(20), await shop.sku(20)];
    const orders = Array.from({ length: 60 }, () => randomUUID());
    // Nửa số đơn liệt kê SKU ngược thứ tự: sẽ deadlock nếu khóa theo thứ tự trong đơn.
    await Promise.all(
      orders.map((order, i) =>
        shop.created(
          order,
          i % 2
            ? [
                [a, 1],
                [b, 1],
              ]
            : [
                [b, 1],
                [a, 1],
              ],
        ),
      ),
    );
    const types = await Promise.all(orders.map(async (order) => (await shop.events(order))[0]));
    const reserved = orders.filter((_order, i) => types[i]?.type === "StockReserved");
    expect(reserved).toHaveLength(20);
    expect(types.filter((event) => event?.type === "StockRejected")).toHaveLength(40);
    expect(await shop.stock(a)).toEqual({ on_hand: 20, reserved: 20 });

    const results = await Promise.allSettled(
      reserved.flatMap((order) => [
        shop.confirmed(order, [
          [a, 1],
          [b, 1],
        ]),
        shop.expired(order),
      ]),
    );
    const { rows } = await db.pool.query(
      "SELECT count(*)::int AS sold FROM stock_reservations WHERE status = 'COMMITTED' AND sku_id = $1",
      [a],
    );
    const failed = results.filter((result) => result.status === "rejected");
    expect(
      failed.every((r) => /no reserved stock/.test(String((r as PromiseRejectedResult).reason))),
    ).toBe(true);
    expect(failed).toHaveLength(20 - rows[0].sold);
    expect(await shop.stock(a)).toEqual({ on_hand: 20 - rows[0].sold, reserved: 0 });
    expect(await shop.stock(b)).toEqual(await shop.stock(a));
  });
});
