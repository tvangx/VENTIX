import type { EventPaths } from "@/lib/api";
import { VN_OFFSET_MS } from "./format";
import { PROVINCE_BY_SLUG } from "./provinces";

// Bộ lọc trang Khám phá nằm trong query string của URL (chia sẻ link, quay lại vẫn giữ) và được
// đổi sang query của GET /v1/events (event-service, S-204). Giá trị lạ trên URL bị bỏ qua thay vì
// làm hỏng trang.

export type CatalogQuery = NonNullable<EventPaths["/v1/events"]["get"]["parameters"]["query"]>;
export type SaleStatus = NonNullable<CatalogQuery["sale_status"]>;

export const DATE_PRESETS = ["today", "weekend", "month", "range"] as const;
export type DatePreset = (typeof DATE_PRESETS)[number];

export const PRICE_BANDS = {
  "under-300k": { label: "Dưới 300k", max: 299_999 },
  "300k-1m": { label: "300k đến 1 triệu", min: 300_000, max: 1_000_000 },
  "1m-2m": { label: "1 đến 2 triệu", min: 1_000_001, max: 2_000_000 },
  "over-2m": { label: "Trên 2 triệu", min: 2_000_001 },
} as const satisfies Record<string, { label: string; min?: number; max?: number }>;
export type PriceBand = keyof typeof PRICE_BANDS;

/** Thanh kéo giá: đầu phải ở mức cao nhất nghĩa là không giới hạn trên. */
export const PRICE_SLIDER_MAX = 3_000_000;
export const PRICE_SLIDER_STEP = 50_000;

export interface PriceRange {
  min?: number;
  max?: number;
}

const PRICE_RE = /^(\d{0,10})-(\d{0,10})$/;

/** Khoảng giá của giá trị `price` trên URL: tên mức có sẵn hoặc "min-max" (bỏ trống một đầu được). */
export function priceRange(value: string | null): PriceRange | null {
  if (!value) return null;
  if (Object.hasOwn(PRICE_BANDS, value)) {
    const band: PriceRange = PRICE_BANDS[value as PriceBand];
    return {
      ...(band.min !== undefined ? { min: band.min } : {}),
      ...(band.max !== undefined ? { max: band.max } : {}),
    };
  }
  const [, min, max] = PRICE_RE.exec(value) ?? [];
  const range = { ...(min ? { min: Number(min) } : {}), ...(max ? { max: Number(max) } : {}) };
  if (range.min === undefined && range.max === undefined) return null;
  return range.min !== undefined && range.max !== undefined && range.min > range.max ? null : range;
}

/** Vị trí hai đầu thanh kéo → giá trị `price`; trùng một mức có sẵn thì dùng tên mức đó. */
export function priceFromSlider([low, high]: readonly [number, number]): string | null {
  const min = low > 0 ? low : undefined;
  const max = high < PRICE_SLIDER_MAX ? high : undefined;
  if (min === undefined && max === undefined) return null;
  const band = (Object.keys(PRICE_BANDS) as PriceBand[]).find((key) => {
    const range = priceRange(key);
    return range?.min === min && range?.max === max;
  });
  return band ?? `${min ?? ""}-${max ?? ""}`;
}

/** Ngược lại với `priceFromSlider`; mức lẻ (299.999, 1.000.001) làm tròn về nấc gần nhất. */
export function priceToSlider(value: string | null): [number, number] {
  const range = priceRange(value);
  const snap = (n: number) =>
    Math.min(PRICE_SLIDER_MAX, Math.round(n / PRICE_SLIDER_STEP) * PRICE_SLIDER_STEP);
  const high = range?.max === undefined ? PRICE_SLIDER_MAX : snap(range.max);
  const low = Math.min(snap(range?.min ?? 0), PRICE_SLIDER_MAX - PRICE_SLIDER_STEP);
  return [low, Math.max(high, low + PRICE_SLIDER_STEP)];
}

/** `price_desc` event-service chưa hỗ trợ: sắp ở trình duyệt (xem `useCatalogList`). */
export const SORTS = {
  start_at: "Sắp diễn ra",
  price_asc: "Giá thấp trước",
  price_desc: "Giá cao trước",
} as const;
export type ExploreSort = keyof typeof SORTS;

export const SALE_STATUS_OPTIONS: Record<SaleStatus, string> = {
  ON_SALE: "Đang mở bán",
  UPCOMING: "Sắp mở bán",
  CLOSED: "Đã đóng bán",
};

export const DATE_LABELS: Record<DatePreset, string> = {
  today: "Hôm nay",
  weekend: "Cuối tuần này",
  month: "Tháng này",
  range: "Chọn ngày",
};

export interface ExploreFilters {
  q: string;
  date: DatePreset | null;
  /** YYYY-MM-DD theo giờ Việt Nam; chỉ dùng khi date = "range". */
  from: string | null;
  to: string | null;
  /** Tên mức giá có sẵn hoặc khoảng "min-max"; đọc bằng `priceRange`. */
  price: string | null;
  status: SaleStatus | null;
  /** Slug tỉnh/thành (34 đơn vị mới); lọc ở trình duyệt, xem `provinces.ts`. */
  province: string | null;
  /** Slug thể loại do ai-service suy ra (AI-09); lọc ở trình duyệt, xem `useCatalogList`. */
  category: string | null;
  sort: ExploreSort;
}

export const DEFAULT_FILTERS: ExploreFilters = {
  q: "",
  date: null,
  from: null,
  to: null,
  price: null,
  status: null,
  province: null,
  category: null,
  sort: "start_at",
};

/** Giới hạn của event-service cho `q`. */
export const MAX_QUERY_LENGTH = 100;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
/** Cùng mẫu slug thể loại ở ai-service; danh sách thật lấy từ GET /v1/categories. */
const CATEGORY_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MAX_CATEGORY_LENGTH = 40;

function pick<T extends string>(value: string | null, allowed: readonly T[]): T | null {
  return allowed.find((item) => item === value) ?? null;
}

function validDay(value: string | null): string | null {
  if (!value || !DAY_RE.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value) ? value : null;
}

function validCategory(value: string | null): string | null {
  return value && value.length <= MAX_CATEGORY_LENGTH && CATEGORY_RE.test(value) ? value : null;
}

export function parseFilters(params: URLSearchParams): ExploreFilters {
  const date = pick(params.get("date"), DATE_PRESETS);
  const from = date === "range" ? validDay(params.get("from")) : null;
  const to = date === "range" ? validDay(params.get("to")) : null;
  return {
    q: (params.get("q") ?? "").trim().slice(0, MAX_QUERY_LENGTH),
    // "range" chưa chọn mốc nào vẫn giữ để hiện ô chọn ngày; khi đó không lọc theo ngày.
    date,
    from,
    to: from && to && to < from ? from : to,
    price: priceRange(params.get("price")) ? params.get("price") : null,
    status: pick(params.get("status"), Object.keys(SALE_STATUS_OPTIONS) as SaleStatus[]),
    province: PROVINCE_BY_SLUG.has(params.get("province") ?? "") ? params.get("province") : null,
    category: validCategory(params.get("category")),
    sort: pick(params.get("sort"), Object.keys(SORTS) as ExploreSort[]) ?? DEFAULT_FILTERS.sort,
  };
}

/** Ngược lại với parseFilters; bỏ giá trị mặc định để URL gọn. */
export function filtersToSearch(filters: ExploreFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.date) params.set("date", filters.date);
  if (filters.date === "range") {
    if (filters.from) params.set("from", filters.from);
    if (filters.to) params.set("to", filters.to);
  }
  if (filters.price) params.set("price", filters.price);
  if (filters.status) params.set("status", filters.status);
  if (filters.province) params.set("province", filters.province);
  if (filters.category) params.set("category", filters.category);
  if (filters.sort !== DEFAULT_FILTERS.sort) params.set("sort", filters.sort);
  return params;
}

export function hasActiveFilters(filters: ExploreFilters): boolean {
  return Boolean(
    filters.q ||
    filters.date ||
    filters.price ||
    filters.status ||
    filters.province ||
    filters.category,
  );
}

/** Ngày (theo giờ Việt Nam) của thời điểm `now`, dạng YYYY-MM-DD. */
export function vnDay(now: number): string {
  return new Date(now + VN_OFFSET_MS).toISOString().slice(0, 10);
}

function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** 00:00 giờ Việt Nam của một ngày, dạng ISO có múi giờ như event-service yêu cầu. */
function vnMidnight(day: string): string {
  return `${day}T00:00:00+07:00`;
}

/** Khoảng [from, before) theo giờ Việt Nam cho bộ lọc ngày. */
export function dateRange(
  filters: Pick<ExploreFilters, "date" | "from" | "to">,
  now: number,
): { start_from?: string; start_before?: string } {
  const today = vnDay(now);
  switch (filters.date) {
    case "today":
      return { start_from: vnMidnight(today), start_before: vnMidnight(addDays(today, 1)) };
    case "weekend": {
      // Thứ Bảy và Chủ Nhật gần nhất; đang trong cuối tuần thì lấy từ hôm nay.
      const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
      const saturday = weekday === 0 ? addDays(today, -1) : addDays(today, (6 - weekday) % 7);
      const start = weekday === 0 || weekday === 6 ? today : saturday;
      return { start_from: vnMidnight(start), start_before: vnMidnight(addDays(saturday, 2)) };
    }
    case "month": {
      const [year, month] = today.split("-").map(Number) as [number, number];
      const next =
        month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, "0")}-01`;
      return { start_from: vnMidnight(today), start_before: vnMidnight(next) };
    }
    case "range":
      return {
        ...(filters.from ? { start_from: vnMidnight(filters.from) } : {}),
        ...(filters.to ? { start_before: vnMidnight(addDays(filters.to, 1)) } : {}),
      };
    default:
      return {};
  }
}

/** Query gửi GET /v1/events. `cursor` thêm khi tải trang sau. */
export function toCatalogQuery(filters: ExploreFilters, now: number): CatalogQuery {
  const price = priceRange(filters.price);
  return {
    sort: filters.sort === "price_desc" ? "price_asc" : filters.sort,
    ...(filters.q ? { q: filters.q } : {}),
    ...dateRange(filters, now),
    ...(price?.min !== undefined ? { min_price_vnd: price.min } : {}),
    ...(price?.max !== undefined ? { max_price_vnd: price.max } : {}),
    ...(filters.status ? { sale_status: filters.status } : {}),
  };
}
