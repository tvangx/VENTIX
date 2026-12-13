import { HttpResponse } from "msw";
import { SERVICE_PREFIX, type TicketPaths } from "@/lib/api";
import { mockId, priceOf, seatById, state, type MockOrder } from "../db";
import { authenticate, mockService, problem } from "./typed";

const api = mockService<TicketPaths>(SERVICE_PREFIX.ticket);
const STEP_MS = 30_000;

export const ticketHandlers = [
  api.get("/v1/public/tickets/{ticketId}", ({ params }) => {
    const ticket = state.tickets.find((item) => item.id === params.ticketId);
    if (!ticket) return problem(404, "TICKET_NOT_FOUND", "Không tìm thấy vé");
    return HttpResponse.json({
      ticket_id: ticket.id,
      status: ticket.status,
      active: ticket.status === "ACTIVE",
      nft: {
        status: "NOT_REQUESTED",
        provider: null,
        token_id: null,
        tx_hash: null,
        explorer_url: null,
      },
    });
  }),

  api.get("/v1/organizer/events/{eventId}/check-in-stats", ({ request, params }) => {
    const auth = authenticate(request);
    if (!auth.ok) return auth.response;
    if (!auth.grant.organizerId) return problem(403, "FORBIDDEN", "Cần token ban tổ chức");
    const tickets = state.tickets.filter(
      (ticket) =>
        ticket.event_id === params.eventId &&
        ["ACTIVE", "FROZEN", "CHECKED_IN"].includes(ticket.status),
    );
    return HttpResponse.json({
      event_id: params.eventId,
      checked_in: tickets.filter((ticket) => ticket.status === "CHECKED_IN").length,
      total: tickets.length,
    });
  }),

  api.get("/v1/tickets", ({ request }) => {
    const auth = authenticate(request);
    if (!auth.ok) return auth.response;
    const query = new URL(request.url).searchParams;
    const cursor = query.get("cursor") ?? "";
    const limit = Number(query.get("limit") ?? 20);
    const rest = state.tickets
      .filter((ticket) => ticket.user_id === auth.grant.userId && ticket.id > cursor)
      .sort((a, b) => a.id.localeCompare(b.id));
    const items = rest.slice(0, limit);
    return HttpResponse.json({
      items,
      next_cursor: rest.length > limit ? (items[items.length - 1]?.id ?? null) : null,
    });
  }),

  api.get("/v1/tickets/{ticketId}/token", ({ request, params }) => {
    const auth = authenticate(request);
    if (!auth.ok) return auth.response;
    const ticket = state.tickets.find((item) => item.id === params.ticketId);
    if (ticket?.user_id !== auth.grant.userId) {
      return problem(404, "TICKET_NOT_FOUND", "Không tìm thấy vé");
    }
    if (ticket.status !== "ACTIVE") {
      return problem(409, "TICKET_NOT_ACTIVE", "Vé không ở trạng thái hoạt động");
    }
    const now = Date.now();
    const step = Math.floor(now / STEP_MS);
    const token = String(step % 1_000_000).padStart(6, "0");
    return HttpResponse.json({
      ticket_id: ticket.id,
      secret_version: ticket.secret_version,
      token,
      step_seconds: STEP_MS / 1000,
      server_time: new Date(now).toISOString(),
      expires_at: new Date((step + 1) * STEP_MS).toISOString(),
      qr_payload: JSON.stringify({
        version: 1,
        ticket_id: ticket.id,
        secret_version: ticket.secret_version,
        token,
      }),
    });
  }),
];

/** Như ticket-service khi nhận OrderConfirmed: mỗi chỗ một vé. */
export function issueTickets(order: MockOrder): void {
  const add = (seatId: string | null, refId: string, classId: string) =>
    state.tickets.push({
      id: mockId("60000000"),
      user_id: order.user_id,
      order_id: order.id,
      event_id: order.event_id,
      seat_id: seatId,
      item_type: seatId ? "TICKET_SEAT" : "TICKET_GA",
      ref_id: refId,
      unit_price_vnd: String(priceOf(order.event_id, classId)),
      status: "ACTIVE",
      secret_version: 1,
    });
  for (const id of order.seat_ids) {
    add(id, id, seatById(order.event_id, id)?.ticket_class_id ?? "");
  }
  for (const item of order.ga_items) {
    for (let i = 0; i < item.quantity; i += 1) {
      add(null, item.ticket_class_id, item.ticket_class_id);
    }
  }
}
