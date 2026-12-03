import { randomUUID } from "node:crypto";
import { PRODUCTS, merchApp, type MerchApp } from "../helpers/merch-app";

const KEY = "test-internal-key-1234";

describe("internal merch quotes (integration)", () => {
  let app: MerchApp;
  beforeAll(async () => {
    app = await merchApp({ INTERNAL_API_KEY: KEY });
  });
  afterAll(() => app?.close());

  const quote = (body: object, key = KEY) =>
    app.http.post("/v1/internal/quotes").set("X-Internal-Key", key).send(body);

  it("quotes current server prices", async () => {
    const { eventId, product, sku } = await app.organizer();
    const { id } = await product();
    const [shirt, pin] = [
      await sku(id, { price_vnd: 250_000 }),
      await sku(id, { price_vnd: 40_000 }),
    ];
    const res = await quote({
      event_id: eventId,
      ticket_class_ids: [randomUUID()],
      merch_items: [
        { sku_id: shirt.id, quantity: 2 },
        { sku_id: pin.id.toUpperCase(), quantity: 1 },
      ],
    }).expect(200);
    expect(res.body).toEqual({
      lines: [
        { sku_id: shirt.id, quantity: 2, unit_price_vnd: 250_000 },
        { sku_id: pin.id, quantity: 1, unit_price_vnd: 40_000 },
      ],
      merch_amount_vnd: 540_000,
      discount_vnd: 0,
    });
  });

  it("requires the internal key, a user token is not enough", async () => {
    const res = await app.http
      .post("/v1/internal/quotes")
      .set("Authorization", `Bearer ${await app.token(randomUUID())}`)
      .send({})
      .expect(401);
    expect(res.body.code).toBe("INTERNAL_AUTH_REQUIRED");
    await quote({}, "wrong-key").expect(401);
  });

  it("rejects unknown, inactive and other-event SKUs, combos and bad input", async () => {
    const { eventId, product, sku, send } = await app.organizer();
    const created = await product();
    const { id } = await sku(created.id);
    const items = (sku_id: string, quantity = 1) => [{ sku_id, quantity }];
    const expectCode = async (body: object, status: number, code?: string) => {
      const res = await quote({ event_id: eventId, ...body }).expect(status);
      if (code) expect(res.body.code).toBe(code);
    };
    await expectCode({ merch_items: items(randomUUID()) }, 404, "SKU_NOT_FOUND");
    await expectCode({ event_id: randomUUID(), merch_items: items(id) }, 409, "SKU_NOT_FOR_EVENT");
    await expectCode(
      { merch_items: [], combo_items: [{ combo_id: randomUUID(), quantity: 1 }] },
      422,
      "COMBO_NOT_SUPPORTED",
    );
    await expectCode({ merch_items: items(id, 0) }, 400);
    await expectCode({ merch_items: [...items(id), ...items(id)] }, 400);

    await send("patch", `${PRODUCTS}/${created.id}`, {
      status: "INACTIVE",
      version: created.version,
    }).expect(200);
    await expectCode({ merch_items: items(id) }, 404, "SKU_NOT_FOUND");
  });
});
