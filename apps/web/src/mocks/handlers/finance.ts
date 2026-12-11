import { HttpResponse } from "msw";
import { SERVICE_PREFIX, type FinancePaths, type FinanceSchemas } from "@/lib/api";
import {
  ORDER_TTL_MS,
  findEvent,
  priceOf,
  seatsOf,
  soldSeats,
  splitVat,
  state,
  skuById,
  type MockOrder,
} from "../db";
import { authenticate, mockService, problem } from "./typed";

const api = mockService<FinancePaths>(SERVICE_PREFIX.finance);
type StatsResponse = FinanceSchemas["schemas"]["StatsResponse"];

function page<T extends { id: string }>(items: T[], request: Request) {
  const query = new URL(request.url).searchParams;
  const limit = Math.min(Math.max(Number(query.get("limit") ?? 50) || 50, 1), 200);
  const cursor = query.get("cursor");
  const start = cursor ? items.findIndex((item) => item.id === cursor) + 1 : 0;
  const slice = items.slice(start, start + limit);
  const last = slice[slice.length - 1];
  return { items: slice, next_cursor: start + limit < items.length && last ? last.id : null };
}

/** Thống kê theo ghế đã bán + đơn đã thanh toán trong mock; VAT tách theo ADR-0012. */
export function statsOf(eventId: string): StatsResponse | null {
  const event = findEvent(eventId);
  if (!event) return null;
  const sold = soldSeats(eventId);
  const byClass = new Map<string, number>();
  for (const seat of seatsOf(eventId)) {
    if (sold.has(seat.id))
      byClass.set(seat.ticket_class_id, (byClass.get(seat.ticket_class_id) ?? 0) + 1);
  }
  let merchGross = 0;
  for (const order of state.orders.values()) {
    if (order.event_id !== eventId || order.status !== "CONFIRMED") continue;
    for (const item of order.ga_items) {
      byClass.set(item.ticket_class_id, (byClass.get(item.ticket_class_id) ?? 0) + item.quantity);
    }
    for (const item of order.merch_items) {
      merchGross += (skuById(item.sku_id)?.price_vnd ?? 0) * item.quantity;
    }
  }
  const sales = event.ticket_classes.map((tc) => {
    const count = byClass.get(tc.id) ?? 0;
    return {
      ticket_class_id: tc.id,
      sold: count,
      revenue_vnd: String(count * priceOf(eventId, tc.id)),
    };
  });
  const ticketGross = sales.reduce((sum, row) => sum + Number(row.revenue_vnd), 0);
  const ticketVat = splitVat(ticketGross);
  const merchVat = splitVat(merchGross);
  return {
    event_id: eventId,
    title: event.title,
    sales,
    revenue: [
      {
        category: "TICKET",
        gross_vnd: String(ticketGross),
        net_vnd: ticketVat.net,
        vat_vnd: ticketVat.vat,
      },
      {
        category: "MERCH",
        gross_vnd: String(merchGross),
        net_vnd: merchVat.net,
        vat_vnd: merchVat.vat,
      },
    ],
  };
}

/** Đơn đã thanh toán của sự kiện, mới nhất trước; mock không lưu giờ tạo nên suy từ giờ hết hạn. */
function paidOrders(eventId: string): (MockOrder & { created_at: string })[] {
  return [...state.orders.values()]
    .filter((order) => order.event_id === eventId && order.status === "CONFIRMED")
    .map((order) => ({
      ...order,
      created_at: new Date(Date.parse(order.expires_at) - ORDER_TTL_MS).toISOString(),
    }))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

/** Chủ sự kiện (organizer) hoặc Admin; trả lỗi problem nếu không. */
function ownerOrAdmin(request: Request, eventId: string) {
  const auth = authenticate(request);
  if (!auth.ok) return auth.response;
  const event = findEvent(eventId);
  if (!event) return problem(404, "EVENT_NOT_FOUND", "Không tìm thấy sự kiện");
  const isOwner = auth.grant.organizerId === event.organizer_id && auth.roles.includes("ORGANIZER");
  if (!isOwner && !auth.roles.includes("ADMIN")) {
    return problem(403, "FORBIDDEN", "Chỉ organizer của sự kiện xem được thống kê");
  }
  return null;
}

export const financeHandlers = [
  api.get("/v1/organizer/events/{id}/daily-sales", ({ request, params }) => {
    const denied = ownerOrAdmin(request, params.id);
    if (denied) return denied;
    const days = new Map<string, { sold: number; revenue: number }>();
    for (const order of paidOrders(params.id)) {
      const date = new Date(Date.parse(order.created_at) + VN_OFFSET_MS).toISOString().slice(0, 10);
      const day = days.get(date) ?? { sold: 0, revenue: 0 };
      day.sold += order.seat_ids.length + order.ga_items.reduce((n, item) => n + item.quantity, 0);
      day.revenue += order.total_amount_vnd;
      days.set(date, day);
    }
    return HttpResponse.json({
      event_id: params.id,
      time_zone: "Asia/Ho_Chi_Minh",
      days: [...days]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, day]) => ({ date, sold: day.sold, revenue_vnd: String(day.revenue) })),
    });
  }),

  api.get("/v1/organizer/events/{id}/orders", ({ request, params }) => {
    const denied = ownerOrAdmin(request, params.id);
    if (denied) return denied;
    const limit = Math.min(
      Math.max(Number(new URL(request.url).searchParams.get("limit") ?? 20) || 20, 1),
      200,
    );
    return HttpResponse.json({
      event_id: params.id,
      orders: paidOrders(params.id)
        .slice(0, limit)
        .map((order) => ({
          order_id: order.id,
          created_at: order.created_at,
          total_vnd: String(order.total_amount_vnd),
          refunded: false,
          items: [
            ...order.seat_ids.map(() => ({
              item_type: "TICKET_SEAT",
              ticket_class_id: null,
              quantity: 1,
              unit_price_vnd: 0,
            })),
            ...order.ga_items.map((item) => ({
              item_type: "TICKET_GA",
              ticket_class_id: item.ticket_class_id,
              quantity: item.quantity,
              unit_price_vnd: priceOf(params.id, item.ticket_class_id),
            })),
            ...order.merch_items.map((item) => ({
              item_type: "MERCH",
              ticket_class_id: null,
              quantity: item.quantity,
              unit_price_vnd: skuById(item.sku_id)?.price_vnd ?? 0,
            })),
          ],
        })),
    });
  }),

  api.get("/v1/whoami", ({ request }) => {
    const auth = authenticate(request);
    if (!auth.ok) return auth.response;
    return HttpResponse.json({ userId: auth.grant.userId, roles: auth.roles });
  }),

  api.get("/v1/organizer/events/{id}/stats", ({ request, params }) => {
    const auth = authenticate(request);
    if (!auth.ok) return auth.response;
    const event = findEvent(params.id);
    if (!event) return problem(404, "EVENT_NOT_FOUND", "Không tìm thấy sự kiện");
    const isOwner =
      auth.grant.organizerId === event.organizer_id && auth.roles.includes("ORGANIZER");
    if (!isOwner && !auth.roles.includes("ADMIN")) {
      return problem(403, "FORBIDDEN", "Chỉ organizer của sự kiện xem được thống kê");
    }
    const stats = statsOf(params.id);
    return stats
      ? HttpResponse.json(stats)
      : problem(404, "EVENT_NOT_FOUND", "Không tìm thấy sự kiện");
  }),

  api.get("/v1/admin/audit/verify", ({ request }) => {
    const auth = authenticate(request);
    if (!auth.ok) return auth.response;
    if (!auth.roles.includes("ADMIN")) return problem(403, "FORBIDDEN", "Cần quyền Admin");
    return HttpResponse.json({ ok: true, checked: state.audit.length });
  }),

  api.get("/v1/admin/audit", ({ request }) => {
    const auth = authenticate(request);
    if (!auth.ok) return auth.response;
    if (!auth.roles.includes("ADMIN")) return problem(403, "FORBIDDEN", "Cần quyền Admin");
    const query = new URL(request.url).searchParams;
    const action = query.get("action");
    const resourceType = query.get("resource_type");
    const rows = state.audit.filter(
      (row) =>
        (!action || row.action === action) && (!resourceType || row.resource_type === resourceType),
    );
    return HttpResponse.json(page(rows, request));
  }),

  api.get("/v1/admin/dlq", ({ request }) => {
    const auth = authenticate(request);
    if (!auth.ok) return auth.response;
    if (!auth.roles.includes("ADMIN")) return problem(403, "FORBIDDEN", "Cần quyền Admin");
    return HttpResponse.json(page(state.dlq, request));
  }),

  ...(["replay", "discard"] as const).map((action) =>
    api.post(`/v1/admin/dlq/{id}/${action}`, ({ request, params }) => {
      const auth = authenticate(request);
      if (!auth.ok) return auth.response;
      if (!auth.roles.includes("ADMIN")) return problem(403, "FORBIDDEN", "Cần quyền Admin");
      const row = state.dlq.find((item) => item.id === params.id);
      if (!row) return problem(404, "DLQ_NOT_FOUND", "Không tìm thấy message");
      if (row.status === "DISCARDED") return problem(409, "DLQ_DISCARDED", "Message đã bị bỏ");
      if (row.status !== "PENDING") {
        return problem(409, "DLQ_REPLAY_STARTED", "Message đã được phát lại");
      }
      // Mock không có Kafka: phát lại coi như xong ngay.
      row.status = action === "replay" ? "REPLAYED" : "DISCARDED";
      row.version += 1;
      row.updated_at = new Date().toISOString();
      return HttpResponse.json({ id: row.id, status: row.status }, { status: 201 });
    }),
  ),
];
