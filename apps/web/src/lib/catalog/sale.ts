import type { EventSchemas } from "@/lib/api";
import type { SaleStatus } from "./filters";
import { formatDayMonth } from "./format";

export type CatalogCard = EventSchemas["schemas"]["CatalogCard"];
/** Đủ để hiện và chọn một sự kiện (ô chọn sự kiện, thẻ merch). */
export type EventRef = Pick<CatalogCard, "id" | "title" | "start_at">;
export type CatalogDetail = EventSchemas["schemas"]["CatalogDetail"];
export type SalePhase = EventSchemas["schemas"]["SalePhaseResponse"];
export type TicketClass = EventSchemas["schemas"]["TicketClassResponse"];

export interface SaleState {
  status: SaleStatus;
  /** Đợt đang mở, nếu không thì đợt sắp mở gần nhất. */
  phase: SalePhase | null;
  /** Số thứ tự (bắt đầu từ 1) của `phase` trong danh sách đợt đã sắp theo thời gian. */
  phaseNumber: number | null;
}

/**
 * Tình trạng bán theo lịch đợt bán, cùng quy tắc `catalogSaleSummary` của event-service (thẻ danh
 * sách đã có sẵn `sale_status`; trang chi tiết phải tự tính từ `sale_phases`).
 */
export function saleStateOf(phases: SalePhase[], now: number): SaleState {
  const sorted = sortPhases(phases);
  const index = sorted.findIndex(
    (p) => Date.parse(p.starts_at) <= now && Date.parse(p.ends_at) > now,
  );
  const nextIndex = sorted.findIndex((p) => Date.parse(p.starts_at) > now);
  const chosen = index >= 0 ? index : nextIndex;
  return {
    status: index >= 0 ? "ON_SALE" : nextIndex >= 0 ? "UPCOMING" : "CLOSED",
    phase: chosen >= 0 ? (sorted[chosen] ?? null) : null,
    phaseNumber: chosen >= 0 ? chosen + 1 : null,
  };
}

export function sortPhases(phases: SalePhase[]): SalePhase[] {
  return [...phases].sort(
    (a, b) => a.starts_at.localeCompare(b.starts_at) || a.id.localeCompare(b.id),
  );
}

/** Nhãn ngắn trên thẻ sự kiện. */
export function cardStatusLabel(card: CatalogCard): string {
  if (card.sale_status === "ON_SALE") {
    return card.sale_queue_enabled ? "Đang mở bán · có hàng chờ" : "Đang mở bán";
  }
  if (card.sale_status === "UPCOMING" && card.next_sale_starts_at) {
    return `Mở bán ${formatDayMonth(card.next_sale_starts_at)}`;
  }
  return "Đã đóng bán";
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Gốc (origin) của kho ảnh công khai nếu build có cấu hình `VITE_PUBLIC_ASSET_BASE_URL`. */
function configuredAssetOrigin(): string | null {
  const base = import.meta.env.VITE_PUBLIC_ASSET_BASE_URL;
  if (!base) return null;
  try {
    return new URL(base).origin;
  } catch {
    return null;
  }
}

/**
 * URL ảnh có an toàn để đặt vào `<img src>` không. Cho phép: https; đường dẫn cùng origin (`/…`, không
 * phải `//host`); http chỉ khi là máy cục bộ, cùng hostname với trang đang mở (chạy dev qua IP LAN) hoặc
 * đúng origin kho ảnh đã cấu hình. Chặn javascript:, data:, và http tới host lạ.
 */
export function isSafeImageUrl(url: string): boolean {
  if (url.startsWith("/")) return !url.startsWith("//");
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol === "https:") return true;
  if (parsed.protocol !== "http:") return false;
  if (LOOPBACK.has(parsed.hostname)) return true;
  if (typeof window !== "undefined" && parsed.hostname === window.location.hostname) return true;
  return parsed.origin === configuredAssetOrigin();
}

/**
 * Ảnh banner: ưu tiên `banner_url` do API Event trả (ảnh upload qua MinIO, xem `isSafeImageUrl`); nếu
 * không có thì dùng ảnh seed V-104 trong apps/web/public/seed/banners. Còn lại trả null để thẻ dùng bìa
 * poster chữ.
 */
export function bannerSrc(bannerKey: string | null, bannerUrl?: string | null): string | null {
  if (bannerUrl && isSafeImageUrl(bannerUrl)) return bannerUrl;
  return bannerKey && /^seed\/banners\/[a-z0-9-]+\.jpg$/.test(bannerKey) ? `/${bannerKey}` : null;
}

/** Ảnh cho thẻ nhỏ (danh sách, gợi ý tìm kiếm): ưu tiên thumbnail, thiếu thì dùng banner. */
export function thumbnailSrc(card: {
  banner_key: string | null;
  banner_url?: string | null;
  thumbnail_url?: string | null;
}): string | null {
  if (card.thumbnail_url && isSafeImageUrl(card.thumbnail_url)) return card.thumbnail_url;
  return bannerSrc(card.banner_key, card.banner_url);
}

export type TierTone = 1 | 2 | 3 | 4;

/**
 * Màu hạng vé theo quy chuẩn V-105: hạng đắt nhất xanh lá nhạt, rồi xanh lá đậm, xanh lá, xám.
 * Sự kiện có hơn 4 hạng thì các hạng rẻ hơn dùng màu xám.
 */
export function tierTones(classes: TicketClass[]): Map<string, TierTone> {
  const byPrice = [...classes].sort(
    (a, b) => b.price_vnd - a.price_vnd || a.id.localeCompare(b.id),
  );
  return new Map(byPrice.map((tc, i) => [tc.id, Math.min(i + 1, 4) as TierTone]));
}

/** Nút hành động chính ở trang chi tiết; `to` là trang đích khi nút bấm được. */
export function primaryAction(
  detail: CatalogDetail,
  sale: SaleState,
  now: number,
): { label: string; enabled: boolean; to: "queue" | "seats" | "buy" | null } {
  if (Date.parse(detail.end_at) <= now) return { label: "Đã diễn ra", enabled: false, to: null };
  if (sale.status === "CLOSED") return { label: "Đã đóng bán", enabled: false, to: null };
  if (sale.status === "UPCOMING") {
    const start = sale.phase ? ` ${formatDayMonth(sale.phase.starts_at)}` : "";
    return { label: `Mở bán${start}`, enabled: false, to: null };
  }
  if (sale.phase?.queue_enabled) return { label: "Vào phòng chờ", enabled: true, to: "queue" };
  return { ...purchaseStep(detail), enabled: true };
}

/** Bước mua vé khi không phải chờ, hoặc khi đã tới lượt. */
export function purchaseStep(detail: CatalogDetail): { label: string; to: "seats" | "buy" } {
  const seated = detail.ticket_classes.some((tc) => tc.kind === "SEATED");
  return seated && detail.seat_map
    ? { label: "Chọn ghế", to: "seats" }
    : { label: "Mua vé", to: "buy" };
}
