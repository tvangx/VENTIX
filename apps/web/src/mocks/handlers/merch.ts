import { HttpResponse } from "msw";
import { SERVICE_PREFIX, type MerchPaths } from "@/lib/api";
import { seedMerch } from "../seed";
import { mockId, state, type MockOrder, type MockPickup } from "../db";
import { notFound, page, tenant, versionConflict } from "./organizer";
import { authenticate, mockService, problem, UUID_RE } from "./typed";

const api = mockService<MerchPaths>(SERVICE_PREFIX.merch);

const meta = () => {
  const now = new Date().toISOString();
  return { version: 0, created_at: now, updated_at: now };
};
const ownProduct = (orgId: string, id: string) =>
  state.merch.products.find((p) => p.id === id && p.organizer_id === orgId);

/** Tạo mã nhận merch khi đơn đã thanh toán, như consumer `merch-pickup-v1`. */
export function openPickup(order: MockOrder): void {
  const items = order.merch_items.flatMap(({ sku_id, quantity }) => {
    const sku = state.merch.skus.find((item) => item.id === sku_id);
    const product = state.merch.products.find((item) => item.id === sku?.product_id);
    if (!sku || !product) return [];
    const { name: product_name, organizer_id } = product;
    return [
      {
        sku_id,
        product_name,
        attributes: sku.attributes,
        thumbnail_url: null,
        quantity,
        organizer_id,
      },
    ];
  });
  const [first] = items;
  if (!first) return;
  const id = mockId("70000000");
  const code = `MERCH${id.slice(-5)}`.toUpperCase();
  state.pickups.unshift({
    id,
    user_id: order.user_id,
    organizer_id: first.organizer_id,
    order_id: order.id,
    event_id: order.event_id,
    status: "PENDING",
    picked_up_at: null,
    created_at: new Date().toISOString(),
    items: items.map(({ organizer_id: _organizer, ...item }) => (void _organizer, item)),
    code,
    qr_payload: `VENTIX-MERCH:${code}`,
  });
}

const myPickup = ({ user_id: _u, organizer_id: _o, handover_key: _k, ...view }: MockPickup) => {
  void [_u, _o, _k];
  return view;
};
const deskPickup = (row: MockPickup) => {
  const { code: _code, qr_payload: _qr, ...view } = myPickup(row);
  void [_code, _qr];
  return view;
};
const findPickup = (orgId: string, text: string) => {
  const code = text.toUpperCase().replace("VENTIX-MERCH:", "").replace(/[\s-]/g, "");
  return state.pickups.find((row) => row.code === code && row.organizer_id === orgId);
};

// Bám services/merch/src/modules/catalog. Mock không có upload ảnh sản phẩm.
const organizerHandlers = [
  api.post("/v1/pickup-desk/lookup", async ({ request }) => {
    const t = tenant(request);
    if (!t.ok) return t.response;
    const row = findPickup(t.orgId, (await request.json()).code);
    if (!row) return problem(404, "PICKUP_NOT_FOUND", "Không tìm thấy đơn merch có mã này");
    return HttpResponse.json(deskPickup(row));
  }),

  api.post("/v1/pickup-desk/hand-over", async ({ request }) => {
    const t = tenant(request);
    if (!t.ok) return t.response;
    const key = request.headers.get("Idempotency-Key") ?? "";
    if (!UUID_RE.test(key)) return problem(400, "INVALID_IDEMPOTENCY_KEY", "Thiếu Idempotency-Key");
    const row = findPickup(t.orgId, (await request.json()).code);
    if (!row) return problem(404, "PICKUP_NOT_FOUND", "Không tìm thấy đơn merch có mã này");
    if (row.status === "CANCELLED") return problem(409, "PICKUP_CANCELLED", "Đơn đã hoàn tiền");
    if (row.status === "PICKED_UP" && row.handover_key !== key) {
      return problem(409, "ALREADY_PICKED_UP", "Đơn này đã được phát hàng");
    }
    if (row.status === "PENDING") {
      row.status = "PICKED_UP";
      row.picked_up_at = new Date().toISOString();
      row.handover_key = key;
    }
    return HttpResponse.json(deskPickup(row));
  }),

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

  api.get("/v1/pickups", ({ request }) => {
    const auth = authenticate(request);
    if (!auth.ok) return auth.response;
    const orderId = new URL(request.url).searchParams.get("order_id");
    const items = state.pickups
      .filter((row) => row.user_id === auth.grant.userId && (!orderId || row.order_id === orderId))
      .map(myPickup);
    return HttpResponse.json({ items, next_cursor: null });
  }),

  api.get("/v1/combos", ({ request }) => {
    const eventId = new URL(request.url).searchParams.get("event_id") ?? "";
    return HttpResponse.json({
      items: state.merch.combos.filter((combo) => combo.event_id === eventId),
    });
  }),
];
