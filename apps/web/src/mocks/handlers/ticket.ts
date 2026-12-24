import { HttpResponse } from "msw";
import { SERVICE_PREFIX, type TicketPaths } from "@/lib/api";
import { mockId, priceOf, seatById, state, type MockOrder } from "../db";
import { authenticate, mockService, problem } from "./typed";

const api = mockService<TicketPaths>(SERVICE_PREFIX.ticket);
const STEP_MS = 30_000;

type Guard = { ok: true } | { ok: false; response: HttpResponse<never> };

function organizer(request: Request): Guard {
  const auth = authenticate(request);
  if (!auth.ok) return auth;
  if (!auth.grant.organizerId || !auth.roles.includes("ORGANIZER")) {
    return { ok: false, response: problem(403, "FORBIDDEN", "Cần token ban tổ chức") };
  }
  return { ok: true };
}

const unassigned = (eventId: string) => {
  const taken = new Set(state.gates.flatMap((gate) => gate.ticket_ids));
  return state.tickets.filter(
    (ticket) =>
      ticket.event_id === eventId &&
      ["ACTIVE", "FROZEN"].includes(ticket.status) &&
      !taken.has(ticket.id),
  );
};

const gateNotFound = () => problem(404, "GATE_NOT_FOUND", "Không tìm thấy cổng");

function setStaff(
  request: Request,
  gateId: string,
  staffId: string,
  revoke: boolean,
): HttpResponse<
  TicketPaths["/v1/gates/{gateId}/staff"]["post"]["responses"]["201"]["content"]["application/json"]
> {
  const auth = organizer(request);
  if (!auth.ok) return auth.response;
  const gate = state.gates.find((item) => item.id === gateId);
  if (!gate) return gateNotFound();
  gate.staff_user_ids = gate.staff_user_ids.filter((id) => id !== staffId);
  if (!revoke) gate.staff_user_ids.push(staffId);
  return HttpResponse.json(
    {
      id: mockId("70000000"),
      gate_id: gate.id,
      staff_user_id: staffId,
      revoked_at: revoke ? new Date().toISOString() : null,
    },
    { status: 201 },
  );
}

export const ticketHandlers = [
  api.get("/v1/gates", ({ request }) => {
    const auth = organizer(request);
    if (!auth.ok) return auth.response;
    const eventId = new URL(request.url).searchParams.get("event_id") ?? "";
    return HttpResponse.json({
      items: state.gates
        .filter((gate) => gate.event_id === eventId)
        .map(({ ticket_ids, ...gate }) => ({ ...gate, ticket_count: ticket_ids.length })),
      next_cursor: null,
      unassigned_ticket_count: unassigned(eventId).length,
    });
  }),

  api.post("/v1/gates", async ({ request }) => {
    const auth = organizer(request);
    if (!auth.ok) return auth.response;
    const body = (await request.json()) as { event_id: string; name: string };
    const name = body.name.trim();
    if (state.gates.some((gate) => gate.event_id === body.event_id && gate.name === name)) {
      return problem(409, "GATE_NAME_EXISTS", "Sự kiện đã có cổng tên này");
    }
    const gate = { id: mockId("70000000"), event_id: body.event_id, name };
    state.gates.push({ ...gate, staff_user_ids: [], ticket_ids: [] });
    return HttpResponse.json(gate, { status: 201 });
  }),

  api.post("/v1/gates/{gateId}/staff", async ({ request, params }) => {
    const body = (await request.json()) as { staff_user_id: string };
    return setStaff(request, params.gateId, body.staff_user_id, false);
  }),

  api.post("/v1/gates/{gateId}/staff/revoke", async ({ request, params }) => {
    const body = (await request.json()) as { staff_user_id: string };
    return setStaff(request, params.gateId, body.staff_user_id, true);
  }),

  api.post("/v1/gates/{gateId}/tickets/unassigned", ({ request, params }) => {
    const auth = organizer(request);
    if (!auth.ok) return auth.response;
    const gate = state.gates.find((item) => item.id === params.gateId);
    if (!gate) return gateNotFound();
    const ids = unassigned(gate.event_id).map((ticket) => ticket.id);
    gate.ticket_ids.push(...ids);
    return HttpResponse.json({ gate_id: gate.id, assigned_count: ids.length }, { status: 201 });
  }),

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
