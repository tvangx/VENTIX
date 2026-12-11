import { neutralizeDelimiters } from "../guardrail/injection";
import type {
  CatalogCard,
  CatalogClient,
  CatalogEvent,
  CatalogProduct,
  CatalogSearch,
} from "../ingest/catalog-client";

export const CHAT_EVENT_PROMPT = { name: "chat-event-answer", version: "v1" } as const;

/** Catalog đầy đủ mà nhánh EVENT_INFO cần: lấy chi tiết sự kiện/merch + tìm theo tên. */
export type ChatEventCatalog = CatalogClient & CatalogSearch;

const MAX_DESCRIPTION_CHARS = 3000;
const MAX_SEARCH_LIST_ITEMS = 5;

const VN_DATE_TIME = new Intl.DateTimeFormat("vi-VN", {
  timeZone: "Asia/Ho_Chi_Minh",
  hour: "2-digit",
  minute: "2-digit",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour12: false,
});

export function formatVietnamDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const parts = Object.fromEntries(VN_DATE_TIME.formatToParts(date).map((p) => [p.type, p.value]));
  return `${parts.hour}:${parts.minute} ngày ${parts.day}/${parts.month}/${parts.year} (giờ Việt Nam)`;
}

export function formatVnd(amount: number): string {
  return `${amount.toLocaleString("vi-VN")} VND`;
}

export function formatEventFacts(event: CatalogEvent, products: readonly CatalogProduct[]): string {
  const lines: string[] = [
    `Tên sự kiện: ${event.title}`,
    `Thời gian bắt đầu: ${formatVietnamDateTime(event.start_at)}`,
    `Thời gian kết thúc: ${formatVietnamDateTime(event.end_at)}`,
    `Địa điểm: ${event.venue.name} — ${event.venue.address}`,
  ];
  if (typeof event.venue.capacity === "number") {
    lines.push(`Sức chứa địa điểm: ${event.venue.capacity.toLocaleString("vi-VN")} chỗ`);
  }
  if (event.ticket_classes.length > 0) {
    const sorted = [...event.ticket_classes].sort((a, b) => a.price_vnd - b.price_vnd);
    lines.push("Các hạng vé và giá:");
    for (const tc of sorted) {
      lines.push(`- ${tc.name}: ${formatVnd(tc.price_vnd)}`);
    }
  } else {
    lines.push("Các hạng vé và giá: chưa có thông tin hạng vé.");
  }

  if (products.length > 0) {
    lines.push("Vật phẩm (merch) của sự kiện:");
    for (const prod of products.slice(0, 15)) {
      const available = prod.skus.reduce((sum, sku) => sum + Math.max(0, sku.available), 0);
      const stock =
        available > 0 ? `còn ${available.toLocaleString("vi-VN")} sản phẩm` : "tạm hết hàng";
      lines.push(`- ${prod.name} (${stock})`);
    }
  } else {
    lines.push("Vật phẩm (merch) của sự kiện: sự kiện hiện không bán merch trên hệ thống.");
  }
  return lines.join("\n");
}

export interface EventPromptBundle {
  prompt: string;
  factsText: string;
  descriptionText: string;
}

export function buildEventPrompt(
  question: string,
  event: CatalogEvent,
  products: readonly CatalogProduct[],
): EventPromptBundle {
  const factsText = neutralizeDelimiters(formatEventFacts(event, products));
  const rawDesc = event.description.trim();
  const descriptionText =
    rawDesc.length > 0
      ? neutralizeDelimiters(rawDesc).slice(0, MAX_DESCRIPTION_CHARS)
      : "(Sự kiện chưa có mô tả chi tiết.)";
  const prompt = [
    "<event_facts>",
    factsText,
    "</event_facts>",
    "<event_description>",
    descriptionText,
    "</event_description>",
    "<question>",
    neutralizeDelimiters(question),
    "</question>",
  ].join("\n");
  return { prompt, factsText, descriptionText };
}

const NUMBER_TOKEN = /\d+(?:[.,]\d+)*/g;
const THOUSAND_GROUPED = /^\d{1,3}(?:[.,]\d{3})+$/;

/** Chuẩn hóa tập con số trong nguồn: giữ cả dạng gốc, bỏ 0 ở đầu ("09" → "9") và dạng bỏ dấu phân cách nghìn ("500.000" → "500000"). */
function extractSourceNumberForms(text: string): Set<string> {
  const forms = new Set<string>();
  for (const raw of text.match(NUMBER_TOKEN) ?? []) {
    forms.add(raw);
    const noLeadingZero = raw.replace(/^0+(?=\d)/, "");
    forms.add(noLeadingZero);
    if (THOUSAND_GROUPED.test(raw)) {
      const digits = raw.replace(/[.,]/g, "");
      forms.add(digits);
      forms.add(raw.replace(/\./g, ","));
      forms.add(raw.replace(/,/g, "."));
    }
  }
  return forms;
}

/**
 * Hậu kiểm chống bịa số cho câu trả lời sự kiện: mọi con số trong câu trả lời phải có mặt (hoặc
 * khớp sau chuẩn hóa phân cách nghìn/số 0 đầu) trong `<event_facts>` hoặc `<event_description>`.
 */
export function ungroundedEventNumbers(
  answer: string,
  factsText: string,
  descriptionText: string,
): string[] {
  const allowed = extractSourceNumberForms(`${factsText}\n${descriptionText}`);
  const answerNums = answer.match(NUMBER_TOKEN) ?? [];
  const invalid: string[] = [];
  for (const raw of new Set(answerNums)) {
    const noZero = raw.replace(/^0+(?=\d)/, "");
    const digits = THOUSAND_GROUPED.test(raw) ? raw.replace(/[.,]/g, "") : raw;
    if (!allowed.has(raw) && !allowed.has(noZero) && !allowed.has(digits)) {
      invalid.push(raw);
    }
  }
  return invalid;
}

/** Bản tóm tắt cố định (RETRIEVAL_ONLY) khi LLM lỗi hoặc câu trả lời sự kiện bị loại sau hậu kiểm. */
export function formatEventFallback(
  event: CatalogEvent,
  products: readonly CatalogProduct[],
): string {
  return [`Thông tin sự kiện "${event.title}":`, formatEventFacts(event, products)].join("\n");
}

/** Danh sách gợi ý cố định (TEMPLATE) khi người dùng tìm sự kiện không có event_id và khớp nhiều sự kiện. */
export function formatEventSearchList(
  query: string,
  cards: readonly CatalogCard[],
): { answer: string; links: { label: string; url: string }[] } {
  const shown = cards.slice(0, MAX_SEARCH_LIST_ITEMS);
  const lines = shown.map((card, i) => {
    const price =
      card.min_ticket_price_vnd !== null ? ` · từ ${formatVnd(card.min_ticket_price_vnd)}` : "";
    return `${i + 1}. ${card.title} — ${formatVietnamDateTime(card.start_at)} tại ${card.venue_name}${price}`;
  });
  return {
    answer: `Mình tìm thấy các sự kiện liên quan đến "${query}":\n${lines.join("\n")}\nBạn hãy mở trang sự kiện cụ thể để xem chi tiết hoặc hỏi thêm nhé.`,
    links: shown.map((card) => ({ label: card.title, url: `/events/${card.id}` })),
  };
}
