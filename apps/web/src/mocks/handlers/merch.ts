import { HttpResponse } from "msw";
import { SERVICE_PREFIX, type MerchPaths } from "@/lib/api";
import { seedMerch } from "../seed";
import { mockService, problem, UUID_RE } from "./typed";

const api = mockService<MerchPaths>(SERVICE_PREFIX.merch);

export const merchHandlers = [
  api.get("/v1/products", ({ request }) => {
    const eventId = new URL(request.url).searchParams.get("event_id") ?? "";
    if (!UUID_RE.test(eventId)) return problem(400, "INVALID_INPUT", "event_id không hợp lệ");
    const items = seedMerch.products
      .filter((product) => product.event_id === eventId && product.status === "ACTIVE")
      .map(({ id, name, description }) => ({
        id,
        name,
        description,
        thumbnail_url: null,
        skus: seedMerch.skus
          .filter((sku) => sku.product_id === id)
          .map((sku) => ({
            id: sku.id,
            sku_code: sku.sku_code,
            attributes: sku.attributes,
            price_vnd: sku.price_vnd,
            available: sku.on_hand,
          })),
      }));
    return HttpResponse.json({ items, next_cursor: null });
  }),

  api.get("/v1/combos", ({ request }) => {
    const eventId = new URL(request.url).searchParams.get("event_id") ?? "";
    return HttpResponse.json({
      items: seedMerch.combos.filter((combo) => combo.event_id === eventId),
    });
  }),
];
