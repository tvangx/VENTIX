import { tierTones, type CatalogDetail, type TierTone } from "@/lib/catalog/sale";
import { seatName } from "@/lib/seatmap/geometry";
import type { PublicSeat } from "@/lib/seatmap/seat-ids";
import type { OrderItem } from "./orders";

export interface TicketLine {
  id: string;
  name: string;
  tone: TierTone;
  seats: string[];
  quantity: number;
  price: number;
}

/** Gộp các dòng của đơn theo hạng vé. */
export function ticketLines(
  items: readonly OrderItem[],
  event: CatalogDetail | undefined,
  seats: ReadonlyMap<string, PublicSeat>,
): TicketLine[] {
  const tones = tierTones(event?.ticket_classes ?? []);
  const lines = new Map<string, TicketLine>();
  for (const item of items) {
    const seat = seats.get(item.ref_id);
    const classId = seat?.ticket_class_id ?? item.ref_id;
    const ticketClass = event?.ticket_classes.find((tc) => tc.id === classId);
    const id = ticketClass?.id ?? item.item_type;
    const line = lines.get(id) ?? {
      id,
      name: ticketClass?.name ?? "Vé",
      tone: tones.get(classId) ?? 4,
      seats: [],
      quantity: 0,
      price: 0,
    };
    line.quantity += item.quantity;
    line.price += item.quantity * item.unit_price_vnd;
    if (seat) line.seats.push(seatName({ rowLabel: seat.row_label, seatNo: seat.seat_no }));
    lines.set(id, line);
  }
  for (const line of lines.values()) {
    line.seats.sort((a, b) => a.localeCompare(b, "vi", { numeric: true }));
  }
  return [...lines.values()];
}
