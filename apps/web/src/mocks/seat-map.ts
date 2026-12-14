import type { SeatMapLayout } from "@/lib/seatmap/layout";
import type { PublicSeat } from "@/lib/seatmap/seat-ids";
import { seatsOf } from "./db";
import type { SeedEvent } from "./seed";
import { FOOTBALL_EVENT_ID, stadiumLayout } from "./stadium-layout";

// Seed V-104 chưa có seat map (event-service sinh ở S-205), nên mock tự sinh layout từ `capacity`
// của các hạng SEATED: mỗi hạng một block (A, B… theo giá giảm dần), chia thành các khu A1, A2…
// ≤ 400 ghế, hàng ≤ 20 ghế. Trong hợp đồng, block là `zones[]` và khu là `zones[].blocks[]`. Đúng định dạng `seat_map.layout` của event-service; tổng số ghế bằng tổng capacity.

const MAX_BLOCK_SEATS = 400;
const MAX_ROW_SEATS = 20;

function rowLabel(index: number): string {
  // A…Z, rồi AA, AB…
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  return index < 26
    ? (letters[index] ?? "A")
    : `${letters[Math.floor(index / 26) - 1] ?? "A"}${letters[index % 26] ?? "A"}`;
}

function split(total: number, parts: number): number[] {
  const base = Math.floor(total / parts);
  return Array.from({ length: parts }, (_, i) => base + (i < total % parts ? 1 : 0));
}

export function mockSeatMapLayout(event: SeedEvent): SeatMapLayout | null {
  if (event.id === FOOTBALL_EVENT_ID) {
    return stadiumLayout(event.ticket_classes.map((tc) => tc.id));
  }
  const seated = event.ticket_classes
    .filter((tc) => tc.kind === "SEATED")
    .sort((a, b) => b.price_vnd - a.price_vnd);
  if (seated.length === 0) return null;
  return {
    zones: seated.map((tc, zi) => {
      const letter = rowLabel(zi);
      const blockSizes = split(tc.capacity, Math.ceil(tc.capacity / MAX_BLOCK_SEATS));
      return {
        name: `Block ${letter}`,
        blocks: blockSizes.map((size, bi) => ({
          name: `${letter}${bi + 1}`,
          rows: split(size, Math.ceil(size / MAX_ROW_SEATS)).map((seats, ri) => ({
            label: rowLabel(ri),
            seats,
            ticket_class_id: tc.id,
          })),
        })),
      };
    }),
    // Khu đứng (issue #98): mỗi hạng GA một khu, tên lấy theo hạng.
    ga_areas: event.ticket_classes
      .filter((tc) => tc.kind === "GA")
      .map((tc) => ({ name: tc.name, ticket_class_id: tc.id })),
  };
}

/** UUID và vị trí từng ghế (`GET /v1/events/{id}/seats`): ghế mock của mỗi hạng rải theo thứ tự layout. */
export function mockPublicSeats(event: SeedEvent): PublicSeat[] {
  const remaining = new Map(
    event.ticket_classes.map((tc) => [
      tc.id,
      seatsOf(event.id)
        .filter((seat) => seat.ticket_class_id === tc.id)
        .values(),
    ]),
  );
  return (mockSeatMapLayout(event)?.zones ?? [])
    .flatMap((zone) =>
      zone.blocks.flatMap((block) =>
        block.rows.flatMap((row) =>
          Array.from({ length: row.seats }, (_, i) => ({
            seat_id: remaining.get(row.ticket_class_id)?.next().value?.id ?? "",
            ticket_class_id: row.ticket_class_id,
            zone_name: zone.name,
            block_name: block.name,
            row_label: row.label,
            seat_no: i + 1,
          })),
        ),
      ),
    )
    .sort((a, b) => a.seat_id.localeCompare(b.seat_id));
}
