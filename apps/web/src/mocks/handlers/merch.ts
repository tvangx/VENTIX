import { HttpResponse } from "msw";
import { SERVICE_PREFIX, type MerchPaths } from "@/lib/api";
import { seedMerch } from "../seed";
import { state } from "../db";
import { notFound, page, tenant, versionConflict } from "./organizer";
import { mockService, problem, UUID_RE } from "./typed";

const api = mockService<MerchPaths>(SERVICE_PREFIX.merch);

const meta = () => {
  const now = new Date().toISOString();
  return { version: 0, created_at: now, updated_at: now };
};
const ownProduct = (orgId: string, id: string) =>
  state.merch.products.find((p) => p.id === id && p.organizer_id === orgId);

// Bám services/merch/src/modules/catalog. Mock không có upload ảnh sản phẩm.
const organizerHandlers = [
  api.get("/v1/organizer/combos", ({ request }) => {
    const t = tenant(request);
    if (!t.ok) return t.response;
    const eventId = new URL(request.url).searchParams.get("event_id") ?? "";
    return HttpResponse.json({
      items: state.merch.combos.filter((combo) => combo.event_id === eventId),
    });
  }),

  api.post("/v1/organizer/combos", async ({ request }) => {
    const t = tenant(request);
    if (!t.ok) return t.response;
    const body = await request.json();
    const own = (skuId: string) => {
      const sku = state.merch.skus.find((item) => item.id === skuId);
      const product = sku && ownProduct(t.orgId, sku.product_id);
      return product?.event_id === body.event_id;
    };
    if (!body.items?.length || !body.items.every((item) => own(item.sku_id))) {
      return problem(422, "INVALID_SKU", "Món không thuộc sự kiện này");
    }
    const combo = {
      id: crypto.randomUUID(),
      event_id: body.event_id,
      ticket_class_id: body.ticket_class_id,
      name: body.name,
      discount_pct: body.discount_pct,
      items: body.items.map((item) => ({ sku_id: item.sku_id, quantity: item.quantity })),
    };
    state.merch.combos.push(combo);
    const { event_id: _event, ...view } = combo;
    void _event;
    return HttpResponse.json(view, { status: 201 });
  }),

  api.delete("/v1/organizer/combos/{id}", ({ request, params }) => {
    const t = tenant(request);
    if (!t.ok) return t.response;
    const index = state.merch.combos.findIndex((combo) => combo.id === params.id);
    if (index < 0) return problem(404, "NOT_FOUND", "Không tìm thấy combo");
    state.merch.combos.splice(index, 1);
    return new HttpResponse(null, { status: 204 });
  }),

  api.get("/v1/organizer/categories", ({ request }) => {
    const t = tenant(request);
    return t.ok ? HttpResponse.json(seedMerch.categories) : t.response;
  }),

  api.get("/v1/organizer/products", ({ request }) => {
    const t = tenant(request);
    if (!t.ok) return t.response;
    const eventId = new URL(request.url).searchParams.get("event_id");
    const items = state.merch.products.filter(
      (p) => p.organizer_id === t.orgId && (!eventId || p.event_id === eventId),
    );
    return HttpResponse.json(page(items, request.url));
  }),

  api.post("/v1/organizer/products", async ({ request }) => {
    const t = tenant(request);
    if (!t.ok) return t.response;
    const product = {
      ...(await request.json()),
      ...meta(),
      id: crypto.randomUUID(),
      organizer_id: t.orgId,
      image_url: null,
      thumbnail_url: null,
    };
    state.merch.products.push(product);
    return HttpResponse.json(product, { status: 201 });
  }),

  api.patch("/v1/organizer/products/{id}", async ({ request, params }) => {
    const t = tenant(request);
    if (!t.ok) return t.response;
    const { version, ...changes } = await request.json();
    const product = ownProduct(t.orgId, params.id);
    if (!product) return notFound();
    if (product.version !== version) return versionConflict();
    return HttpResponse.json(Object.assign(product, changes, { version: version + 1 }));
  }),

  api.get("/v1/organizer/products/{productId}/skus", ({ request, params }) => {
    const t = tenant(request);
    if (!t.ok) return t.response;
    if (!ownProduct(t.orgId, params.productId)) return notFound();
    const items = state.merch.skus.filter((sku) => sku.product_id === params.productId);
    return HttpResponse.json(page(items, request.url));
  }),

  api.post("/v1/organizer/products/{productId}/skus", async ({ request, params }) => {
    const t = tenant(request);
    if (!t.ok) return t.response;
    if (!ownProduct(t.orgId, params.productId)) return notFound();
    const body = await request.json();
    const sku = {
      ...body,
      ...meta(),
      id: crypto.randomUUID(),
      product_id: params.productId,
      reserved: 0,
      available: body.on_hand,
    };
    state.merch.skus.push(sku);
    return HttpResponse.json(sku, { status: 201 });
  }),

  api.patch("/v1/organizer/products/{productId}/skus/{id}", async ({ request, params }) => {
    const t = tenant(request);
    if (!t.ok) return t.response;
    const { version, ...changes } = await request.json();
    const sku = state.merch.skus.find((row) => row.id === params.id);
    if (!sku || !ownProduct(t.orgId, sku.product_id)) return notFound();
    if (sku.version !== version) return versionConflict();
    return HttpResponse.json(Object.assign(sku, changes, { version: version + 1 }));
  }),

  api.post(
    "/v1/organizer/products/{productId}/skus/{id}/stock-adjustments",
    async ({ request, params }) => {
      const t = tenant(request);
      if (!t.ok) return t.response;
      const { delta } = await request.json();
      const sku = state.merch.skus.find((row) => row.id === params.id);
      if (!sku || !ownProduct(t.orgId, sku.product_id)) return notFound();
      if (sku.available + delta < 0) return problem(409, "STOCK_OUT_OF_RANGE", "Kho không đủ");
      sku.on_hand += delta;
      sku.available += delta;
      return HttpResponse.json(sku);
    },
  ),
];

export const merchHandlers = [
  ...organizerHandlers,

  api.get("/v1/products", ({ request }) => {
    const eventId = new URL(request.url).searchParams.get("event_id") ?? "";
    if (!UUID_RE.test(eventId)) return problem(400, "INVALID_INPUT", "event_id không hợp lệ");
    const items = state.merch.products
      .filter((product) => product.event_id === eventId && product.status === "ACTIVE")
      .map(({ id, name, description }) => ({
        id,
        name,
        description,
        thumbnail_url: null,
        skus: state.merch.skus
          .filter((sku) => sku.product_id === id)
          .map((sku) => ({
            id: sku.id,
            sku_code: sku.sku_code,
            attributes: sku.attributes,
            price_vnd: sku.price_vnd,
            available: sku.available,
          })),
      }));
    return HttpResponse.json({ items, next_cursor: null });
  }),

  api.get("/v1/combos", ({ request }) => {
    const eventId = new URL(request.url).searchParams.get("event_id") ?? "";
    return HttpResponse.json({
      items: state.merch.combos.filter((combo) => combo.event_id === eventId),
    });
  }),
];
