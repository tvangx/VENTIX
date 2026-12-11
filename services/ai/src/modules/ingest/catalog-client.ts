import { z } from "zod";

/**
 * Client REST catalog công khai (event + merch) qua Kong (ADR-0026 quyết định 3).
 * Chỉ parse các trường AI cần; trường thừa bị bỏ qua để event/merch thêm trường không làm vỡ ingest.
 */
const catalogEventSchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  description: z.string(),
  start_at: z.string(),
  end_at: z.string(),
  venue: z.object({
    name: z.string(),
    address: z.string(),
    capacity: z.number().int().optional(),
  }),
  ticket_classes: z.array(z.object({ name: z.string(), price_vnd: z.number().int() })),
  /** Chỉ cần `ends_at` để AI-03 loại sự kiện đã đóng bán; không bắt buộc để catalog cũ không vỡ. */
  sale_phases: z.array(z.object({ ends_at: z.string() })).optional(),
});

const catalogProductSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  description: z.string().nullable().optional(),
  skus: z.array(z.object({ id: z.string().uuid(), available: z.number().int() })),
});

const productPageSchema = z.object({
  items: z.array(catalogProductSchema),
  next_cursor: z.string().uuid().nullable(),
});

/** Thẻ sự kiện trong danh sách catalog `GET /v1/events` (tìm kiếm AI-13); chỉ các trường cần hiển thị. */
const catalogCardSchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  start_at: z.string(),
  venue_name: z.string(),
  min_ticket_price_vnd: z.number().int().nullable(),
});

const catalogPageSchema = z.object({ items: z.array(catalogCardSchema) });

export type CatalogEvent = z.infer<typeof catalogEventSchema>;
export type CatalogCard = z.infer<typeof catalogCardSchema>;
export type CatalogProduct = z.infer<typeof catalogProductSchema>;

/** Lỗi tạm thời của catalog (5xx, timeout, mạng): Inbox thử lại, hết lượt thì vào DLQ. */
export class CatalogUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CatalogUnavailableError";
  }
}

/**
 * Catalog từ chối yêu cầu (4xx khác 404 và 429): lỗi nằm ở tham số, không phải catalog sập. Là lớp con của
 * CatalogUnavailableError để ingest giữ nguyên hành vi cũ (thử lại rồi DLQ); tìm kiếm (AI-13) bắt
 * riêng lớp này để không báo nhầm 503.
 */
export class CatalogRejectedError extends CatalogUnavailableError {
  constructor(readonly status: number) {
    super(`catalog rejected the request (${status})`);
    this.name = "CatalogRejectedError";
  }
}

export interface CatalogClient {
  /** `null` khi sự kiện không còn công khai (404: đã hủy hoặc chưa publish). */
  getEvent(eventId: string): Promise<CatalogEvent | null>;
  listProducts(eventId: string): Promise<CatalogProduct[]>;
}

/** Tham số tìm kiếm catalog đã chuẩn hóa (xem `toCatalogQuery` của module search). */
export type CatalogSearchParams = Readonly<Record<string, string | number | undefined>>;

/**
 * Tìm sự kiện công khai (AI-13). Lỗi mạng/5xx/sai dạng thành CatalogUnavailableError; 4xx (khác 404,
 * 429) thành CatalogRejectedError.
 */
export interface CatalogSearch {
  searchEvents(params: CatalogSearchParams): Promise<CatalogCard[]>;
}

/** Trần số trang merch mỗi sự kiện, chặn vòng lặp vô hạn nếu cursor lỗi. */
const MAX_PRODUCT_PAGES = 20;

export class HttpCatalogClient implements CatalogClient, CatalogSearch {
  constructor(
    private readonly baseUrl: string,
    private readonly timeoutMs: number,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async getEvent(eventId: string): Promise<CatalogEvent | null> {
    const body = await this.get(`/api/event/v1/events/${encodeURIComponent(eventId)}`);
    return body === null ? null : catalogEventSchema.parse(body);
  }

  async listProducts(eventId: string): Promise<CatalogProduct[]> {
    const products: CatalogProduct[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < MAX_PRODUCT_PAGES; page++) {
      const query = new URLSearchParams({ event_id: eventId, limit: "100" });
      if (cursor) query.set("cursor", cursor);
      const body = await this.get(`/api/merch/v1/products?${query.toString()}`);
      if (body === null) return products;
      const parsed = productPageSchema.parse(body);
      products.push(...parsed.items);
      cursor = parsed.next_cursor;
      if (!cursor) return products;
    }
    return products;
  }

  /** Một trang, sắp theo thời gian bắt đầu. */
  async searchEvents(params: CatalogSearchParams): Promise<CatalogCard[]> {
    const query = new URLSearchParams({ sort: "start_at" });
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) query.set(key, String(value));
    }
    const body = await this.get(`/api/event/v1/events?${query.toString()}`);
    if (body === null) return [];
    const parsed = catalogPageSchema.safeParse(body);
    if (!parsed.success) throw new CatalogUnavailableError("catalog returned an unexpected shape");
    return parsed.data.items;
  }

  private async get(path: string): Promise<unknown> {
    const url = new URL(path, this.baseUrl).toString();
    let res: Response;
    try {
      res = await this.fetchFn(url, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      const reason = err instanceof Error ? err.name : "unknown";
      throw new CatalogUnavailableError(`catalog request failed (${reason})`);
    }
    if (res.status === 404) return null;
    // 429 là lỗi tạm thời (rate limit của Kong), vẫn coi là catalog chưa dùng được.
    if (res.status >= 400 && res.status < 500 && res.status !== 429) {
      throw new CatalogRejectedError(res.status);
    }
    if (!res.ok) throw new CatalogUnavailableError(`catalog responded ${res.status}`);
    return (await res.json()) as unknown;
  }
}
