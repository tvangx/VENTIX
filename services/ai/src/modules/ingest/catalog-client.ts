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
  venue: z.object({ name: z.string(), address: z.string() }),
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

export type CatalogEvent = z.infer<typeof catalogEventSchema>;
export type CatalogProduct = z.infer<typeof catalogProductSchema>;

/** Lỗi tạm thời của catalog (5xx, timeout, mạng): Inbox thử lại, hết lượt thì vào DLQ. */
export class CatalogUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CatalogUnavailableError";
  }
}

export interface CatalogClient {
  /** `null` khi sự kiện không còn công khai (404: đã hủy hoặc chưa publish). */
  getEvent(eventId: string): Promise<CatalogEvent | null>;
  listProducts(eventId: string): Promise<CatalogProduct[]>;
}

/** Trần số trang merch mỗi sự kiện, chặn vòng lặp vô hạn nếu cursor lỗi. */
const MAX_PRODUCT_PAGES = 20;

export class HttpCatalogClient implements CatalogClient {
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
    if (!res.ok) throw new CatalogUnavailableError(`catalog responded ${res.status}`);
    return (await res.json()) as unknown;
  }
}
