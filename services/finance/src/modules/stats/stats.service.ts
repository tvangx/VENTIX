import { Injectable } from "@nestjs/common";
import { AuthUser, assertSameOrganizer } from "@ticketing/auth-guard";
import { ProblemException } from "@ticketing/common";
import { SqlExecutor } from "@ticketing/outbox-inbox";
import { FinanceRepository } from "../finance.repository";

interface StoredItem {
  item_type: string;
  ticket_class_id?: string;
  quantity: number;
  unit_price_vnd: number;
}

// Ngày của ban tổ chức tính theo giờ Việt Nam (không có DST), không phải UTC.
export const REPORT_TIME_ZONE = "Asia/Ho_Chi_Minh";

@Injectable()
export class StatsService {
  constructor(private readonly repo: FinanceRepository) {}

  // Một snapshot cho kiểm tra tenant và mọi read-model, kể cả khi đang hoàn tiền.
  private snapshot<T>(
    eventId: string,
    user: AuthUser,
    read: (exec: SqlExecutor, event: { title: string }) => Promise<T>,
  ) {
    return this.repo.db.transaction(async (exec) => {
      await exec.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const [event] = await exec.query<{ organizer_id: string; title: string }>(
        "SELECT organizer_id,title FROM events_ref WHERE event_id=$1::uuid",
        [eventId],
      );
      if (!event)
        throw new ProblemException("EVENT_NOT_FOUND", 404, "Sự kiện chưa có trong finance");
      if (!user.roles.includes("ADMIN")) assertSameOrganizer(user, event.organizer_id);
      return read(exec, event);
    });
  }

  get(eventId: string, user: AuthUser) {
    return this.snapshot(eventId, user, async (exec, event) => {
      const sales = await exec.query(
        "SELECT ticket_class_id,sold,revenue_vnd::text FROM event_sales_stats WHERE event_id=$1::uuid ORDER BY ticket_class_id",
        [eventId],
      );
      const revenue = await exec.query(
        "SELECT category,gross_vnd::text,net_vnd::text,vat_vnd::text FROM event_revenue_stats WHERE event_id=$1::uuid ORDER BY category",
        [eventId],
      );
      return { event_id: eventId, title: event.title, sales, revenue };
    });
  }

  // Vé (category TICKET) chưa bị đảo, gom theo ngày giờ Việt Nam; chỉ trả ngày có đơn.
  dailySales(eventId: string, user: AuthUser) {
    return this.snapshot(eventId, user, async (exec) => {
      const days = await exec.query(
        `SELECT to_char((r.created_at AT TIME ZONE $2)::date,'YYYY-MM-DD') AS date,
          sum(q.quantity)::int AS sold, sum(r.gross_vnd)::text AS revenue_vnd
        FROM revenue_records r
        CROSS JOIN LATERAL (
          SELECT COALESCE(sum((i->>'quantity')::int),0) AS quantity FROM jsonb_array_elements(r.items) i
        ) q
        WHERE r.event_id=$1::uuid AND r.category='TICKET' AND r.reversed_at IS NULL
        GROUP BY 1 ORDER BY 1`,
        [eventId, REPORT_TIME_ZONE],
      );
      return { event_id: eventId, time_zone: REPORT_TIME_ZONE, days };
    });
  }

  // Đơn đã thanh toán mới nhất (kể cả đã hoàn tiền, cờ refunded). Không có thông tin người mua.
  recentOrders(eventId: string, user: AuthUser, limit: number) {
    return this.snapshot(eventId, user, async (exec) => {
      const rows = await exec.query<{
        order_id: string;
        created_at: Date;
        total_vnd: string;
        refunded: boolean;
        items: StoredItem[][];
      }>(
        `SELECT order_id, min(created_at) AS created_at, sum(gross_vnd)::text AS total_vnd,
          bool_and(reversed_at IS NOT NULL) AS refunded,
          jsonb_agg(items ORDER BY CASE category WHEN 'TICKET' THEN 0 ELSE 1 END) AS items
        FROM revenue_records WHERE event_id=$1::uuid
        GROUP BY order_id ORDER BY min(created_at) DESC, order_id DESC LIMIT $2::int`,
        [eventId, limit],
      );
      const orders = rows.map((r) => ({
        order_id: r.order_id,
        created_at: r.created_at.toISOString(),
        // Chỉ các trường cần cho màn hình; không lộ ref_id (ghế/sản phẩm) hay ID người mua.
        items: r.items.flat().map((i) => ({
          item_type: i.item_type,
          ticket_class_id: i.ticket_class_id ?? null,
          quantity: i.quantity,
          unit_price_vnd: i.unit_price_vnd,
        })),
        total_vnd: r.total_vnd,
        refunded: r.refunded,
      }));
      return { event_id: eventId, orders };
    });
  }
}
