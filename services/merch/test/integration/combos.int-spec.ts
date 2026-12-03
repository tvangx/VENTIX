import { randomUUID } from "node:crypto";
import { merchApp, type MerchApp } from "../helpers/merch-app";

const KEY = "test-internal-key-1234";
const COMBOS = "/v1/organizer/combos";

describe("merch combos (integration)", () => {
  let app: MerchApp;
  beforeAll(async () => {
    app = await merchApp({ INTERNAL_API_KEY: KEY });
  });
  afterAll(() => app?.close());

  /** Combo 10% cho hạng VIP gồm 1 áo và 2 pin. */
  async function setup() {
    const organizer = await app.organizer();
    const { eventId, send, product, sku } = organizer;
    const { id } = await product();
    const shirt = (await sku(id, { price_vnd: 99_999 })).id;
    const pin = (await sku(id, { price_vnd: 20_000 })).id;
    const vip = randomUUID();
    const body = {
      event_id: eventId,
      ticket_class_id: vip,
      name: "Combo VIP",
      discount_pct: 10,
      items: [
        { sku_id: shirt, quantity: 1 },
        { sku_id: pin, quantity: 2 },
      ],
    };
    const combo = (await send("post", COMBOS, body).expect(201)).body;
    const quote = async (classId: string, shirts: number, pins: number) => {
      const res = await app.http
        .post("/v1/internal/quotes")
        .set("X-Internal-Key", KEY)
        .send({
          event_id: eventId,
          ticket_class_ids: [classId],
          merch_items: [
            { sku_id: shirt, quantity: shirts },
            { sku_id: pin, quantity: pins },
          ],
        })
        .expect(200);
      return res.body;
    };
    return { ...organizer, body, combo, vip, quote };
  }

  it("discounts merch only when the order has the ticket class and every item", async () => {
    const { vip, quote } = await setup();
    const discounted = await quote(vip, 1, 3);
    expect(discounted.lines.map((l: { unit_price_vnd: number }) => l.unit_price_vnd)).toEqual([
      89_999, 18_000,
    ]);
    expect(discounted).toMatchObject({ merch_amount_vnd: 143_999, discount_vnd: 16_000 });

    const full = { merch_amount_vnd: 159_999, discount_vnd: 0 };
    expect(await quote(randomUUID(), 1, 3)).toMatchObject(full);
    expect(await quote(vip, 1, 1)).toMatchObject({ discount_vnd: 0 });
  });

  it("is public to buyers and managed only by the owner", async () => {
    const { eventId, combo, body, get, send, vip, quote } = await setup();
    const list = () => app.http.get("/v1/combos").query({ event_id: eventId }).expect(200);
    expect((await list()).body.items).toEqual([combo]);
    expect((await get(`${COMBOS}?event_id=${eventId}`).expect(200)).body.items).toEqual([combo]);

    const other = await app.organizer();
    expect((await other.get(`${COMBOS}?event_id=${eventId}`).expect(200)).body.items).toEqual([]);
    await other.send("post", COMBOS, body).expect(400);
    await other.send("delete", `${COMBOS}/${combo.id}`).expect(404);

    await send("delete", `${COMBOS}/${combo.id}`).expect(204);
    expect((await list()).body.items).toEqual([]);
    expect(await quote(vip, 1, 3)).toMatchObject({ discount_vnd: 0 });
  });
});
