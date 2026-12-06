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

/** Ảnh sản phẩm: cùng giới hạn với server merch (JPEG/PNG/WebP, 5 MiB). */
export const PRODUCT_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const PRODUCT_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

export function productImageError(file: File): string | null {
  if (!(PRODUCT_IMAGE_TYPES as readonly string[]).includes(file.type))
    return "Chỉ nhận ảnh JPEG, PNG hoặc WebP.";
  if (file.size === 0) return "Tệp ảnh rỗng.";
  if (file.size > PRODUCT_IMAGE_MAX_BYTES) return "Ảnh lớn hơn 5 MB.";
  return null;
}

export interface VariantInput {
  variant: string;
  price_vnd: number;
  on_hand: number;
}

export interface NewProductInput {
  name: string;
  category_id: string;
  description: string;
  variants: readonly VariantInput[];
  low_stock_threshold: number;
  image: File | null;
}

/**
 * Tạo sản phẩm cùng các phân loại (giá, tồn kho) và ảnh trong một lần bấm. Server không có lệnh gộp
 * nên gọi lần lượt; bước sau lỗi thì sản phẩm vẫn còn và ban tổ chức sửa tiếp trên thẻ sản phẩm.
 */
export async function createProductWithVariants(eventId: string, input: NewProductInput) {
  const product = await api.post("/v1/organizer/products", {
    body: {
      event_id: eventId,
      name: input.name,
      category_id: input.category_id,
      description: input.description,
      status: "ACTIVE",
    },
    headers: newKey(),
  });
  for (const v of input.variants) {
    await api.post("/v1/organizer/products/{productId}/skus", {
      path: { productId: product.id },
      body: {
        sku_code: `SKU-${crypto.randomUUID().toUpperCase()}`,
        attributes: v.variant ? { variant: v.variant } : {},
        price_vnd: v.price_vnd,
        on_hand: v.on_hand,
        low_stock_threshold: input.low_stock_threshold,
      },
      headers: newKey(),
    });
  }
  if (input.image) await uploadProductImage(product.id, product.version, input.image);
  return product;
}

export async function updateProduct(product: Product, form: FormData, image?: File | null) {
  const saved = await api.patch("/v1/organizer/products/{id}", {
    path: { id: product.id },
    body: { ...productBody(form), version: product.version },
    headers: newKey(),
  });
  if (image) await uploadProductImage(product.id, saved.version, image);
}

async function uploadProductImage(productId: string, version: number, file: File) {
  const path = { productId };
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
    body: { upload_id: ticket.upload_id, version },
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

// ---------- Combo vé + merch (V-406) ----------

export type Combo = S["ComboResponse"];
export type ComboInput = S["CreateComboDto"];

const comboKey = (orgId: string, eventId: string) => [...merchKey(orgId), "combos", eventId];

export function useOrgCombos(orgId: string, eventId: string) {
  return useQuery({
    queryKey: comboKey(orgId, eventId),
    queryFn: async () =>
      (await api.get("/v1/organizer/combos", { query: { event_id: eventId } })).items,
  });
}

export function useCreateCombo(orgId: string, eventId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ComboInput) => api.post("/v1/organizer/combos", { body, headers: newKey() }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: comboKey(orgId, eventId) }),
  });
}

export function useDeleteCombo(orgId: string, eventId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api.delete("/v1/organizer/combos/{id}", { path: { id }, headers: newKey() }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: comboKey(orgId, eventId) }),
  });
}
