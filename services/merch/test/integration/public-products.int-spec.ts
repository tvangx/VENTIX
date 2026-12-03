import { randomUUID } from "node:crypto";
import { merchApp, type MerchApp } from "../helpers/merch-app";

describe("public merch products (integration)", () => {
  let app: MerchApp;
  beforeAll(async () => {
    app = await merchApp();
  });
  afterAll(() => app?.close());

  it("lists only products on sale for the event, without a token", async () => {
    const { eventId, product, sku } = await app.organizer();
    const shirt = await product({ name: "Áo" });
    const { id, sku_code } = await sku(shirt.id);
    await app.db.pool.query("UPDATE inventory SET reserved=3 WHERE sku_id=$1", [id]);
    await sku((await product({ status: "INACTIVE" })).id);
    await product({ name: "Chưa có SKU" });

    const list = (query: object) => app.http.get("/v1/products").query(query);
    const res = await list({ event_id: eventId }).expect(200);
    expect(res.body).toEqual({
      items: [
        {
          id: shirt.id,
          name: "Áo",
          description: "",
          thumbnail_url: null,
          skus: [{ id, sku_code, attributes: { size: "M" }, price_vnd: 250_000, available: 7 }],
        },
      ],
      next_cursor: null,
    });
    expect((await list({ event_id: randomUUID() }).expect(200)).body.items).toEqual([]);
    await list({}).expect(400);
  });
});
