import { useQuery } from "@tanstack/react-query";
import type { EventSchemas } from "@/lib/api";
import { apiClient } from "@/lib/http/client";
import { seatKey } from "./geometry";
import type { SeatMapLayout } from "./layout";

export type PublicSeat = EventSchemas["schemas"]["PublicSeat"];
type PublicSeatsPage = EventSchemas["schemas"]["PublicSeatsPage"];

/** UUID kèm vị trí của mọi ghế. Sơ đồ đã công khai không đổi trong cùng phiên bản. */
export function usePublicSeats(eventId: string, version: number | undefined, enabled = true) {
  return useQuery({
    queryKey: ["public-seats", eventId, version],
    enabled: enabled && version !== undefined,
    staleTime: Infinity,
    queryFn: async ({ signal }) => {
      const all: PublicSeat[] = [];
      let cursor: string | null = null;
      do {
        // Không dùng eventApi: OpenAPI khai báo `limit` là object nên kiểu sinh ra không nhận số.
        const { data }: { data: PublicSeatsPage } = await apiClient.get(
          `/event/v1/events/${eventId}/seats`,
          {
            params: { seat_map_version: version, limit: 5000, cursor: cursor ?? undefined },
            signal,
          },
        );
        all.push(...data.items);
        cursor = data.next_cursor;
      } while (cursor);
      return all;
    },
  });
}

export interface SeatIds {
  idOf: ReadonlyMap<string, string>;
  keyOf: ReadonlyMap<string, string>;
}

/** Ghép UUID (booking) với khóa vị trí (sơ đồ). Tên block/khu/hàng là duy nhất trong cấp của nó. */
export function indexSeatIds(layout: SeatMapLayout, seats: readonly PublicSeat[]): SeatIds {
  const rows = new Map<string, [number, number, number]>();
  const rowId = (...names: string[]) => JSON.stringify(names);
  layout.zones.forEach((zone, z) =>
    zone.blocks.forEach((block, b) =>
      block.rows.forEach((row, r) => rows.set(rowId(zone.name, block.name, row.label), [z, b, r])),
    ),
  );
  const idOf = new Map<string, string>();
  const keyOf = new Map<string, string>();
  for (const seat of seats) {
    const row = rows.get(rowId(seat.zone_name, seat.block_name, seat.row_label));
    if (!row) continue;
    const key = seatKey(...row, seat.seat_no);
    idOf.set(key, seat.seat_id);
    keyOf.set(seat.seat_id, key);
  }
  return { idOf, keyOf };
}
