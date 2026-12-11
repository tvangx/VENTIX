import { ProblemException } from "@ticketing/common";
import { z } from "zod";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VND = z.string().regex(/^\d{1,15}$/);

const statsSchema = z.object({
  event_id: z.string().uuid(),
  title: z.string(),
  sales: z.array(z.object({ ticket_class_id: z.string().uuid(), sold: z.number().int().min(0) })),
  revenue: z.array(z.object({ category: z.string(), gross_vnd: VND, net_vnd: VND, vat_vnd: VND })),
});

export type EventStats = z.infer<typeof statsSchema>;

export interface FinanceStatsClient {
  eventStats(accessToken: string, eventId: string): Promise<EventStats>;
}

/**
 * Đọc `GET /api/finance/v1/organizer/events/:id/stats` qua Kong bằng CHÍNH JWT của organizer
 * (finance kiểm role và tenant), không bao giờ dùng internal key. Một đường dẫn GET cố định.
 * 401/403/404 trả lại nguyên nghĩa; mạng, timeout, 5xx, 429 hay sai dạng → 503 FINANCE_UNAVAILABLE.
 */
export class HttpFinanceStatsClient implements FinanceStatsClient {
  constructor(
    private readonly baseUrl: string,
    private readonly timeoutMs: number,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async eventStats(accessToken: string, eventId: string): Promise<EventStats> {
    if (!UUID.test(eventId)) throw notFound();
    const url = new URL(
      `/api/finance/v1/organizer/events/${encodeURIComponent(eventId)}/stats`,
      this.baseUrl,
    );
    let res: Response;
    try {
      res = await this.fetchFn(url.toString(), {
        method: "GET",
        headers: { accept: "application/json", authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw unavailable();
    }
    if (res.status === 401) throw new ProblemException("UNAUTHORIZED", 401, "Chưa xác thực");
    if (res.status === 403) {
      throw new ProblemException("TENANT_MISMATCH", 403, "Không có quyền với sự kiện này");
    }
    if (res.status === 404) throw notFound();
    if (!res.ok) throw unavailable();
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      throw unavailable();
    }
    const parsed = statsSchema.safeParse(body);
    if (!parsed.success) throw unavailable();
    return parsed.data;
  }
}

const notFound = () => new ProblemException("EVENT_NOT_FOUND", 404, "Không tìm thấy sự kiện");
const unavailable = () =>
  new ProblemException("FINANCE_UNAVAILABLE", 503, "Chưa đọc được số liệu bán vé");
