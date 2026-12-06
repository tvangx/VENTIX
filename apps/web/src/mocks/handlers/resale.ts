import { HttpResponse } from "msw";
import { SERVICE_PREFIX, type ResalePaths } from "@/lib/api";
import { mockId, state, type MockResaleOrder } from "../db";
import { authenticate, mockService, problem } from "./typed";

const api = mockService<ResalePaths>(SERVICE_PREFIX.resale);
const MAX_PERCENT = 120;
const maximum = (price: string) => Math.floor((Number(price) * MAX_PERCENT) / 100);

/** Thời gian giữ vé cho người mua (RESALE_ORDER_TTL_SECONDS mặc định 900). */
const ORDER_TTL_MS = 15 * 60 * 1000;

function view(order: MockResaleOrder) {
  return {
    id: order.id,
    listing_id: order.listing_id,
    ticket_id: order.ticket_id,
    event_id: order.event_id,
    amount_vnd: order.amount_vnd,
    status: order.status,
    expires_at: order.expires_at,
    version: order.version,
  };
}

/** Tin đang có người giữ để thanh toán: ẩn khỏi sàn, người khác mua thì báo LISTING_RESERVED. */
function reservedBy(listingId: string): MockResaleOrder | undefined {
  for (const order of state.resaleOrders.values()) {
    if (order.listing_id !== listingId) continue;
    if (order.status === "PAID") return order;
    if (order.status === "AWAITING_PAYMENT") {
      if (Date.parse(order.expires_at) > Date.now()) return order;
      order.status = "EXPIRED";
      order.version += 1;
    }
  }
  return undefined;
}

/** Giả worker: tiền đã giữ escrow thì chuyển vé sang người mua, tin đăng thành SOLD. */
function settleTransfer(order: MockResaleOrder): void {
  if (order.status !== "PAID") return;
  const ticket = state.tickets.find((item) => item.id === order.ticket_id);
  if (ticket) {
    ticket.user_id = order.buyer_id;
    ticket.status = "ACTIVE";
  }
  const listing = state.listings.find((item) => item.id === order.listing_id);
  if (listing) listing.status = "SOLD";
  order.status = "COMPLETED";
  order.version += 1;
}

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
      (item) =>
        item.status === "ACTIVE" && (!eventId || item.event_id === eventId) && !reservedBy(item.id),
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
      item_type: ticket.item_type,
      ref_id: ticket.ref_id,
      seat_id: ticket.seat_id,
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

  api.post("/v1/listings/{listingId}/purchase", ({ request, params }) => {
    const auth = authenticate(request);
    if (!auth.ok) return auth.response;
    const listing = state.listings.find((item) => item.id === params.listingId);
    if (!listing) return problem(404, "LISTING_NOT_FOUND", "Không tìm thấy tin");
    if (listing.status !== "ACTIVE") {
      return problem(409, "LISTING_NOT_AVAILABLE", "Tin không còn mở bán");
    }
    const ticket = state.tickets.find((item) => item.id === listing.ticket_id);
    if (!ticket) return problem(422, "TICKET_NOT_AVAILABLE", "Vé không còn hợp lệ");
    if (ticket.user_id === auth.grant.userId) {
      return problem(409, "CANNOT_BUY_OWN_LISTING", "Không mua được tin của chính mình");
    }
    const held = reservedBy(listing.id);
    if (held && held.buyer_id === auth.grant.userId)
      return HttpResponse.json(view(held), { status: 201 });
    if (held) return problem(409, "LISTING_RESERVED", "Vé đang được giữ cho người khác");
    const order: MockResaleOrder = {
      id: mockId("62000000"),
      listing_id: listing.id,
      ticket_id: listing.ticket_id,
      event_id: listing.event_id,
      amount_vnd: listing.ask_price_vnd,
      status: "AWAITING_PAYMENT",
      expires_at: new Date(Date.now() + ORDER_TTL_MS).toISOString(),
      version: 1,
      buyer_id: auth.grant.userId,
      seller_id: ticket.user_id,
    };
    state.resaleOrders.set(order.id, order);
    return HttpResponse.json(view(order), { status: 201 });
  }),

  api.get("/v1/resale-orders/{orderId}", ({ request, params }) => {
    const auth = authenticate(request);
    if (!auth.ok) return auth.response;
    const order = state.resaleOrders.get(params.orderId);
    if (!order || (order.buyer_id !== auth.grant.userId && order.seller_id !== auth.grant.userId)) {
      return problem(404, "RESALE_ORDER_NOT_FOUND", "Không tìm thấy đơn");
    }
    // Lần hỏi sau khi đã thanh toán: worker đã chuyển vé.
    const snapshot = view(order);
    settleTransfer(order);
    return HttpResponse.json(snapshot);
  }),
];
