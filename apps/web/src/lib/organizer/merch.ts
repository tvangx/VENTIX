import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MerchSchemas } from "@/lib/api";
import { allPages, orgKeys } from "./api";
import { putFile } from "./banner-upload";
import { organizerMerchApi as api } from "./tenant";

type S = MerchSchemas["schemas"];
export type Sku = S["SkuResponse"];
export type Product = S["ProductResponse"] & { skus: Sku[] };

const newKey = () => ({ "Idempotency-Key": crypto.randomUUID() });
const merchKey = (orgId: string) => [...orgKeys.all(orgId), "merch"];

/** Còn bán được bằng hoặc dưới ngưỡng ban tổ chức đặt. */
export const isLowStock = (sku: Sku) => sku.available <= sku.low_stock_threshold;

export function useProducts(orgId: string, eventId: string) {
  return useQuery({
    queryKey: [...merchKey(orgId), eventId],
    staleTime: 0,
    queryFn: async (): Promise<Product[]> => {
      const products = await allPages((cursor) =>
        api.get("/v1/organizer/products", { query: { event_id: eventId, cursor } }),
      );
      return Promise.all(
        products.map(async (product) => ({
          ...product,
          skus: await allPages((cursor) =>
            api.get("/v1/organizer/products/{productId}/skus", {
              path: { productId: product.id },
              query: { cursor },
            }),
          ),
        })),
      );
    },
  });
}

export function useCategories(orgId: string) {
  return useQuery({
    queryKey: [...orgKeys.all(orgId), "merch-categories"],
    queryFn: () => api.get("/v1/organizer/categories"),
  });
}

/** Lệnh ghi từ một form; xong (kể cả lỗi) thì tải lại merch. */
export function useMerchAction(orgId: string, action: (form: FormData) => Promise<unknown>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: action,
    onSettled: () => queryClient.invalidateQueries({ queryKey: merchKey(orgId) }),
  });
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();
const int = (form: FormData, name: string) => Number(form.get(name));

const productBody = (form: FormData) => ({
  name: text(form, "name"),
  category_id: text(form, "category_id"),
  description: text(form, "description"),
  status: form.get("status") === "INACTIVE" ? ("INACTIVE" as const) : ("ACTIVE" as const),
});

export const createProduct = (eventId: string, form: FormData) =>
  api.post("/v1/organizer/products", {
    body: { event_id: eventId, ...productBody(form) },
    headers: newKey(),
  });

export async function updateProduct(product: Product, form: FormData) {
  const saved = await api.patch("/v1/organizer/products/{id}", {
    path: { id: product.id },
    body: { ...productBody(form), version: product.version },
    headers: newKey(),
  });
  const file = form.get("image");
  if (!(file instanceof File) || file.size === 0) return;
  const path = { productId: product.id };
  const ticket = await api.post("/v1/organizer/products/{productId}/image/presign", {
    path,
    body: {
      content_type: file.type as S["PresignImageDto"]["content_type"],
      size_bytes: file.size,
    },
    headers: newKey(),
  });
  await putFile(ticket, file);
  await api.post("/v1/organizer/products/{productId}/image/confirm", {
    path,
    body: { upload_id: ticket.upload_id, version: saved.version },
    headers: newKey(),
  });
}

export function createSku(productId: string, form: FormData) {
  const variant = text(form, "variant");
  return api.post("/v1/organizer/products/{productId}/skus", {
    path: { productId },
    body: {
      // Mã phải duy nhất trên toàn hệ thống và không hiện cho ai, nên tự sinh.
      sku_code: `SKU-${crypto.randomUUID().toUpperCase()}`,
      attributes: variant ? { variant } : {},
      price_vnd: int(form, "price_vnd"),
      on_hand: int(form, "on_hand"),
      low_stock_threshold: int(form, "low_stock_threshold"),
    },
    headers: newKey(),
  });
}

export const updateSku = (sku: Sku, form: FormData) =>
  api.patch("/v1/organizer/products/{productId}/skus/{id}", {
    path: { productId: sku.product_id, id: sku.id },
    body: {
      price_vnd: int(form, "price_vnd"),
      low_stock_threshold: int(form, "low_stock_threshold"),
      version: sku.version,
    },
    headers: newKey(),
  });

/** Gửi phần chênh lệch thay vì số mới: hàng vẫn có thể được bán trong lúc nhập. */
export async function adjustStock(sku: Sku, form: FormData) {
  const delta = int(form, "delta");
  if (delta === 0) return;
  await api.post("/v1/organizer/products/{productId}/skus/{id}/stock-adjustments", {
    path: { productId: sku.product_id, id: sku.id },
    body: { delta, reason: delta > 0 ? "RESTOCK" : "CORRECTION" },
    headers: newKey(),
  });
}
