import { useQuery } from "@tanstack/react-query";
import { ticketApi, type TicketSchemas } from "@/lib/api";
import { useAccount } from "@/lib/auth/account";
import { VN_OFFSET_MS } from "@/lib/catalog/format";
import type { CatalogDetail } from "@/lib/catalog/sale";
import { seatName } from "@/lib/seatmap/geometry";
import { usePublicSeats } from "@/lib/seatmap/seat-ids";

export type Ticket = TicketSchemas["schemas"]["TicketView"];
export type TicketGroup = "upcoming" | "resale" | "past";

/** Mọi vé của người dùng. Tự cập nhật để thấy vé vừa phát hành hoặc vừa soát. */
export function useTickets() {
  const account = useAccount();
  return useQuery({
    queryKey: ["my-tickets", account],
    refetchInterval: 5000,
    queryFn: async ({ signal }) => {
      const all: Ticket[] = [];
      let cursor: string | undefined;
      do {
        const page = await ticketApi.get("/v1/tickets", { query: { limit: 100, cursor }, signal });
        all.push(...page.items);
        cursor = page.next_cursor ?? undefined;
      } while (cursor);
      return all;
    },
  });
}

/**
 * Mã QR hiện tại. Server giữ secret nên mỗi bước TOTP phải lấy mã mới. Hạn tính theo đồng hồ
 * server để máy lệch giờ vẫn đổi mã đúng nhịp.
 */
export function useTicketToken({ id, secret_version }: Ticket) {
  const account = useAccount();
  return useQuery({
    queryKey: ["ticket-token", account, id, secret_version],
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: true,
    queryFn: async ({ signal }) => {
      const token = await ticketApi.get("/v1/tickets/{ticketId}/token", {
        path: { ticketId: id },
        signal,
      });
      const remainingMs = Date.parse(token.expires_at) - Date.parse(token.server_time);
      return {
        payload: token.qr_payload,
        stepMs: token.step_seconds * 1000,
        remainingMs,
        expiresAt: Date.now() + remainingMs,
      };
    },
    refetchInterval: ({ state }) =>
      state.status === "success" && state.data ? state.data.remainingMs : 5000,
  });
}

/** Hạng vé và chỗ ngồi của vé. */
/** Thông tin chỗ của vé hoặc tin bán lại (tin cũ chưa có loại vé thì không có nhãn). */
export type PlaceRef = Pick<Ticket, "event_id"> & {
  item_type: Ticket["item_type"] | null;
  ref_id: string | null;
  seat_id: string | null;
};

export function usePlace(ticket: PlaceRef, event: CatalogDetail | undefined) {
  const seats = usePublicSeats(
    ticket.event_id,
    event?.seat_map?.version,
    ticket.item_type === "TICKET_SEAT",
  );
  const seat = seats.data?.find((item) => item.seat_id === ticket.seat_id);
  const classId = seat?.ticket_class_id ?? ticket.ref_id;
  const className = event?.ticket_classes.find((tc) => tc.id === classId)?.name;
  const seatLabel = seat && seatName({ rowLabel: seat.row_label, seatNo: seat.seat_no });
  const label = [className, seatLabel].filter(Boolean).join(" · ");
  return { seat, className, label, loading: seats.isLoading };
}

/** Vé còn dùng được luôn nằm ở "Sắp tới", kể cả khi chưa tải được sự kiện. */
export function ticketGroup(
  ticket: Ticket,
  event: CatalogDetail | undefined,
  now: number,
): TicketGroup {
  if (ticket.status === "FROZEN") return "resale";
  const ended = event !== undefined && Date.parse(event.end_at) <= now;
  return ticket.status === "ACTIVE" && !ended ? "upcoming" : "past";
}

/** Link thêm sự kiện vào Google Calendar. */
export function calendarUrl(event: CatalogDetail): string {
  const utc = (iso: string) => new Date(iso).toISOString().replace(/[-:]|\.\d{3}/g, "");
  const query = new URLSearchParams({
    action: "TEMPLATE",
    text: event.title,
    dates: `${utc(event.start_at)}/${utc(event.end_at)}`,
    location: `${event.venue.name}, ${event.venue.address}`,
  });
  return `https://calendar.google.com/calendar/render?${query}`;
}

export interface TicketBundle {
  /** `event_id|ngày diễn (giờ VN)`. */
  key: string;
  eventId: string;
  tickets: Ticket[];
}

/**
 * Gộp vé cùng sự kiện, cùng ngày diễn (giờ Việt Nam) thành một nhóm, giữ thứ tự vé đầu tiên của mỗi
 * nhóm. Chưa tải được sự kiện thì gộp theo sự kiện.
 */
export function bundleTickets(
  tickets: readonly Ticket[],
  eventOf: (ticket: Ticket) => CatalogDetail | undefined,
): TicketBundle[] {
  const bundles = new Map<string, TicketBundle>();
  for (const ticket of tickets) {
    const start = eventOf(ticket)?.start_at;
    const day = start ? new Date(Date.parse(start) + VN_OFFSET_MS).toISOString().slice(0, 10) : "";
    const key = `${ticket.event_id}|${day}`;
    const bundle = bundles.get(key);
    if (bundle) bundle.tickets.push(ticket);
    else bundles.set(key, { key, eventId: ticket.event_id, tickets: [ticket] });
  }
  return [...bundles.values()];
}
