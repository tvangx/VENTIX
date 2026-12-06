import { HttpResponse } from "msw";
import { SERVICE_PREFIX, type ResalePaths } from "@/lib/api";
import { mockId, state } from "../db";
import { authenticate, mockService, problem } from "./typed";

const api = mockService<ResalePaths>(SERVICE_PREFIX.resale);
const MAX_PERCENT = 120;
const maximum = (price: string) => Math.floor((Number(price) * MAX_PERCENT) / 100);

const ownedTicket = (userId: string, id: string | undefined) =>
  state.tickets.find((ticket) => ticket.id === id && ticket.user_id === userId);

export const resaleHandlers = [
  api.get("/v1/listings/me", ({ request }) => {
    const auth = authenticate(request);
    if (!auth.ok) return auth.response;
    const items = state.listings.filter((item) => ownedTicket(auth.grant.userId, item.ticket_id));
    return HttpResponse.json({ items, next_cursor: null });
  }),

  api.get("/v1/listings", ({ request }) => {
    const auth = authenticate(request);
    if (!auth.ok) return auth.response;
    const eventId = new URL(request.url).searchParams.get("event_id");
    const items = state.listings.filter(
      (item) => item.status === "ACTIVE" && (!eventId || item.event_id === eventId),
    );
    return HttpResponse.json({ items, next_cursor: null });
  }),

  api.post("/v1/listings/quote", async ({ request }) => {
    const auth = authenticate(request);
    if (!auth.ok) return auth.response;
    const body = await request.json();
    const ticket = ownedTicket(auth.grant.userId, body?.ticket_id);
    if (!ticket) return problem(404, "TICKET_NOT_FOUND", "Không tìm thấy vé");
    return HttpResponse.json({
      ticket_id: ticket.id,
      event_id: ticket.event_id,
      original_price_vnd: ticket.unit_price_vnd,
      ask_price_vnd: String(body?.ask_price_vnd ?? 0),
      maximum_price_vnd: String(maximum(ticket.unit_price_vnd)),
      max_percent: MAX_PERCENT,
    });
  }),

  api.post("/v1/listings", async ({ request }) => {
    const auth = authenticate(request);
    if (!auth.ok) return auth.response;
    const body = await request.json();
    const ticket = ownedTicket(auth.grant.userId, body?.ticket_id);
    if (!ticket) return problem(404, "TICKET_NOT_FOUND", "Không tìm thấy vé");
    if (ticket.status !== "ACTIVE") return problem(409, "TICKET_NOT_AVAILABLE", "Vé đang bị khóa");
    const price = body?.ask_price_vnd ?? 0;
    if (price > maximum(ticket.unit_price_vnd)) {
      return problem(422, "PRICE_CAP_EXCEEDED", "Giá vượt trần");
    }
    ticket.status = "FROZEN";
    const listing = {
      id: mockId("61000000"),
      ticket_id: ticket.id,
      event_id: ticket.event_id,
      original_price_vnd: ticket.unit_price_vnd,
      ask_price_vnd: String(price),
      max_percent: MAX_PERCENT,
      status: "ACTIVE" as const,
      item_type: ticket.seat_id ? ("TICKET_SEAT" as const) : ("TICKET_GA" as const),
      ref_id: ticket.ref_id,
      seat_id: ticket.seat_id ?? null,
      version: 1,
    };
    state.listings.push(listing);
    return HttpResponse.json(listing, { status: 201 });
  }),

  api.post("/v1/listings/{listingId}/cancel", ({ request, params }) => {
    const auth = authenticate(request);
    if (!auth.ok) return auth.response;
    const listing = state.listings.find((item) => item.id === params.listingId);
    const ticket = ownedTicket(auth.grant.userId, listing?.ticket_id);
    if (!listing || !ticket) return problem(404, "LISTING_NOT_FOUND", "Không tìm thấy tin");
    listing.status = "CANCELLED";
    ticket.status = "ACTIVE";
    return HttpResponse.json(listing);
  }),
];
