import { maskPii } from "../guardrail/pii";
import type { CatalogEvent, CatalogProduct } from "./catalog-client";

/**
 * Dòng đánh dấu dữ liệu tổng hợp trong mô tả sự kiện do `scripts/seed-catalog.mjs` tạo.
 * event-service không có cột `synthetic`, nên nhãn đi theo nội dung (AI_PLAN §7, §10).
 */
export const SYNTHETIC_MARKER = "[Dữ liệu tổng hợp]";

/** Trần ký tự `items.content` (TF-IDF/embedding ở AI-03 không cần mô tả dài hơn). */
export const MAX_CONTENT_CHARS = 4000;

export function isSynthetic(description: string): boolean {
  return description.includes(SYNTHETIC_MARKER);
}

function clean(text: string): string {
  return text.normalize("NFC").replace(SYNTHETIC_MARKER, "").replace(/\s+/g, " ").trim();
}

/**
 * Mô tả do organizer tự viết có thể chứa SĐT/email. Che PII trước khi lưu, vì `items` sẽ được gửi đi
 * embedding (AI-03) và đưa vào ngữ cảnh LLM (AI_PLAN §10). Nội dung vẫn là dữ liệu không tin cậy.
 */
export function maskText(text: string): string {
  return maskPii(clean(text)).text;
}

function join(parts: Array<string | null | undefined>): string {
  return maskPii(
    parts
      .map((part) => (part ? clean(part) : ""))
      .filter((part) => part.length > 0)
      .join("\n")
      .slice(0, MAX_CONTENT_CHARS),
  ).text;
}

/** Văn bản của item EVENT: tiêu đề, mô tả, địa điểm, hạng vé, tên merch đi kèm. */
export function eventContent(event: CatalogEvent, products: CatalogProduct[]): string {
  return join([
    event.title,
    event.description,
    `${event.venue.name}, ${event.venue.address}`,
    event.ticket_classes.map((ticketClass) => ticketClass.name).join(", "),
    products.map((product) => product.name).join(", "),
  ]);
}

/** Văn bản của item MERCH: tên, mô tả sản phẩm, tên sự kiện để giữ ngữ cảnh. */
export function productContent(product: CatalogProduct, event: CatalogEvent): string {
  return join([product.name, product.description, event.title]);
}
