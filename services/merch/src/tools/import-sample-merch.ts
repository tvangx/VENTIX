import { createHash } from "node:crypto";
import type { PrismaService } from "../db/prisma.service";
import { sampleMerchEvents } from "./sample-merch.data";

/** Cùng `organizerId` với sự kiện mẫu T-209 (identity seed). */
export const organizerId = "a2050000-0000-4000-8000-000000000001";

const CATEGORY_TEE = "40000000-0000-4000-8000-000000000001";
const CATEGORY_ACCESSORY = "40000000-0000-4000-8000-000000000002";
const CATEGORY_PRINT = "40000000-0000-4000-8000-000000000003";

interface Template {
  key: string;
  categoryId: string;
  name: (venue: string) => string;
  description: string;
  skus: { code: string; attributes: Record<string, string>; priceVnd: number; onHand: number }[];
}

const templates: readonly Template[] = [
  {
    key: "TEE",
    categoryId: CATEGORY_TEE,
    name: (venue) => `Áo thun ${venue}`,
    description: "Áo thun cotton in địa danh sự kiện.",
    skus: ["S", "M", "L", "XL"].map((size) => ({
      code: size,
      attributes: { size },
      priceVnd: 250_000,
      onHand: 40,
    })),
  },
  {
    key: "POSTER",
    categoryId: CATEGORY_PRINT,
    name: (venue) => `Poster A3 ${venue}`,
    description: "Poster giấy mỹ thuật khổ A3.",
    skus: [{ code: "A3", attributes: { size: "A3" }, priceVnd: 90_000, onHand: 100 }],
  },
  {
    key: "TOTE",
    categoryId: CATEGORY_ACCESSORY,
    name: (venue) => `Túi tote ${venue}`,
    description: "Túi vải canvas in địa danh sự kiện.",
    skus: [{ code: "STD", attributes: { color: "Kem" }, priceVnd: 120_000, onHand: 60 }],
  },
];

/** UUID v5-style xác định để import chạy lại không tạo trùng. */
export function stableId(kind: string, key: string): string {
  const h = createHash("sha1").update(`ventix:${kind}:${key}`).digest();
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

export function skuCode(qid: string, template: Template, skuPart: string): string {
  return `T209-${qid}-${template.key}-${skuPart}`.toUpperCase();
}

export interface MerchImportResult {
  products: number;
  skus: number;
  skipped: number;
}

/**
 * Nạp merch MẪU (áo thun, poster, túi tote) cho mỗi sự kiện mẫu T-209. Tên địa điểm là thật
 * (Wikidata); sản phẩm, giá và tồn kho là dữ liệu trình diễn, ghi rõ trong mô tả.
 * Sản phẩm đã có thì bỏ qua cả SKU/tồn kho nên chạy lại không đổi dữ liệu.
 */
export async function importSampleMerch(
  db: PrismaService,
  options: { dryRun: boolean },
): Promise<MerchImportResult> {
  const result: MerchImportResult = { products: 0, skus: 0, skipped: 0 };
  const plan = sampleMerchEvents.flatMap((event) =>
    templates.map((template) => ({ event, template })),
  );
  if (options.dryRun) {
    for (const { template } of plan) {
      result.products++;
      result.skus += template.skus.length;
    }
    return result;
  }
  await db.$transaction(
    async (tx) => {
      for (const { event, template } of plan) {
        const created = await tx.product.createMany({
          data: {
            id: stableId("product", `${event.qid}:${template.key}`),
            organizerId,
            eventId: event.eventId,
            categoryId: template.categoryId,
            name: template.name(event.venue),
            description: `${template.description} Hàng mẫu để trình diễn VENTIX, không phải hàng thật.`,
          },
          skipDuplicates: true,
        });
        if (!created.count) {
          result.skipped++;
          continue;
        }
        const productId = stableId("product", `${event.qid}:${template.key}`);
        for (const sku of template.skus) {
          const code = skuCode(event.qid, template, sku.code);
          await tx.sku.create({
            data: {
              id: stableId("sku", code),
              productId,
              skuCode: code,
              attributes: sku.attributes,
              priceVnd: BigInt(sku.priceVnd),
              inventory: { create: { onHand: sku.onHand, lowStockThreshold: 5 } },
              movements: { create: { delta: sku.onHand, reason: "INITIAL" } },
            },
          });
          result.skus++;
        }
        result.products++;
      }
    },
    { timeout: 120_000 },
  );
  return result;
}
