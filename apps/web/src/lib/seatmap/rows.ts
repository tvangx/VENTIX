// Luật theo ghế của một hàng (#115). Bám services/event/.../seat-map.rows.ts: mọi chỉ số là vị trí
// trong hàng (1..seats), vị trí bị bỏ vẫn chiếm một số ghế, ghế khóa không bán.

export type BlockedReason = "RESERVED" | "WHEELCHAIR" | "OBSTRUCTED" | "OTHER";

export interface SeatOverride {
  index: number;
  ticket_class_id?: string;
  blocked?: BlockedReason;
  label?: string;
  offset?: [number, number];
}

export interface RowRuleSet {
  numbering?: "odd" | "even" | { start?: number; step?: number; skip?: number[] };
  gaps?: number[];
  removed?: number[];
  overrides?: SeatOverride[];
}

export interface RowDefinition extends RowRuleSet {
  seats: number;
  ticket_class_id: string;
}

export interface RowSeat {
  index: number;
  seatNo: number;
  /** Nhãn riêng; null nghĩa là hiển thị `seatNo`. */
  label: string | null;
  blocked: BlockedReason | null;
  ticketClassId: string;
}

const PARITY = { odd: { start: 1, step: 2 }, even: { start: 2, step: 2 } } as const;

function seatNumbers(rule: RowRuleSet["numbering"], count: number): number[] {
  const resolved: { start?: number; step?: number; skip?: number[] } =
    typeof rule === "string" ? PARITY[rule] : (rule ?? {});
  const { start = 1, step = 1, skip = [] } = resolved;
  const skipped = new Set(skip);
  const numbers: number[] = [];
  for (let value = start; numbers.length < count; value += step) {
    if (!skipped.has(value)) numbers.push(value);
  }
  return numbers;
}

/** Các ghế được tạo của một hàng, gồm cả ghế khóa. */
export function rowSeats(row: RowDefinition): RowSeat[] {
  const removed = new Set(row.removed);
  const overrides = new Map((row.overrides ?? []).map((item) => [item.index, item]));
  return seatNumbers(row.numbering, row.seats).flatMap((seatNo, offset) => {
    const index = offset + 1;
    if (removed.has(index)) return [];
    const override = overrides.get(index);
    return [
      {
        index,
        seatNo,
        label: override?.label ?? null,
        blocked: override?.blocked ?? null,
        ticketClassId: override?.ticket_class_id ?? row.ticket_class_id,
      },
    ];
  });
}

export function sellableSeats(row: RowDefinition): RowSeat[] {
  return rowSeats(row).filter((seat) => seat.blocked === null);
}

/** Vị trí lớn nhất mà các luật của hàng nhắc tới, để biết hàng có bị rút ngắn quá không. */
export function highestRulePosition(rules: RowRuleSet): number {
  return Math.max(
    0,
    ...(rules.removed ?? []),
    // Lối đi nằm sau một vị trí nên cần thêm ít nhất một ghế phía sau.
    ...(rules.gaps ?? []).map((position) => position + 1),
    ...(rules.overrides ?? []).map((item) => item.index),
  );
}
