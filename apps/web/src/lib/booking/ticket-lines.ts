import { tierTones, type CatalogDetail, type TierTone } from "@/lib/catalog/sale";
import { seatName } from "@/lib/seatmap/geometry";
import type { PublicSeat } from "@/lib/seatmap/seat-ids";
import { skuName, type MerchProduct } from "./merch";
import type { OrderItem } from "./orders";

export const TONE_CLASS: Record<TierTone, string> = {
  1: "bg-tier-1 text-tier-1-foreground",
  2: "bg-tier-2 text-tier-2-foreground",
  3: "bg-tier-3 text-tier-3-foreground",
  4: "bg-tier-4 text-tier-4-foreground",
};

export interface TicketLine {
  id: string;
  name: string;
  tone: TierTone;
  seats: string[];
  quantity: number;
  price: number;
}

/** Gộp các dòng của đơn theo hạng vé; merch mỗi SKU một dòng. */
export function ticketLines(
  items: readonly OrderItem[],
  event: CatalogDetail | undefined,
  seats: ReadonlyMap<string, PublicSeat>,
  products: readonly MerchProduct[] = [],
): TicketLine[] {
  const tones = tierTones(event?.ticket_classes ?? []);
  const merchNames = new Map(
    products.flatMap((product) => product.skus.map((sku) => [sku.id, skuName(product, sku)])),
  );
  const lines = new Map<string, TicketLine>();
  const merchLast = [...items].sort(
    (a, b) => Number(a.item_type === "MERCH") - Number(b.item_type === "MERCH"),
  );
  for (const item of merchLast) {
    const isMerch = item.item_type === "MERCH";
    const seat = seats.get(item.ref_id);
    const classId = seat?.ticket_class_id ?? item.ref_id;
    const ticketClass = event?.ticket_classes.find((tc) => tc.id === classId);
    const id = isMerch ? item.ref_id : (ticketClass?.id ?? item.item_type);
    const line = lines.get(id) ?? {
      id,
      name: isMerch ? (merchNames.get(id) ?? "Merch") : (ticketClass?.name ?? "Vé"),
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
