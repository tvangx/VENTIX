import { ProblemException } from "@ticketing/common";
import { z } from "zod";

// Ngoại lệ theo ghế của một hàng (#115). Mọi chỉ số là VỊ TRÍ trong hàng (1..seats, trái → phải),
// không phải số ghế, để đổi cách đánh số không làm lệch các ngoại lệ.

export const BLOCKED_REASONS = ["RESERVED", "WHEELCHAIR", "OBSTRUCTED", "OTHER"] as const;
export type BlockedReason = (typeof BLOCKED_REASONS)[number];

export const MAX_ROW_SEATS = 1000;
export const NUMBERING_LIMITS = { start: 100000, step: 100, skip: 100 } as const;
const position = z.number().int().min(1).max(MAX_ROW_SEATS);
const delta = z.number().min(-10000).max(10000);
const numbering = z.union([
  z.enum(["odd", "even"]),
  z
    .object({
      start: z.number().int().min(1).max(NUMBERING_LIMITS.start).optional(),
      step: z.number().int().min(1).max(NUMBERING_LIMITS.step).optional(),
      skip: z.array(z.number().int().min(1).max(1000000)).max(NUMBERING_LIMITS.skip).optional(),
    })
    .strict(),
]);

export const overrideShape = {
  index: position,
  blocked: z.enum(BLOCKED_REASONS).optional(),
  label: z.string().trim().min(1).max(16).optional(),
  offset: z.tuple([delta, delta]).optional(),
};

export const rowShape = {
  label: z.string().trim().min(1).max(16),
  seats: position,
  numbering: numbering.optional(),
  gaps: z.array(position).max(MAX_ROW_SEATS).optional(),
  removed: z.array(position).max(MAX_ROW_SEATS).optional(),
};

interface Override {
  index: number;
  blocked?: BlockedReason;
  label?: string;
}

export interface RowRules<T extends Override = Override> {
  seats: number;
  numbering?: z.infer<typeof numbering>;
  gaps?: number[];
  removed?: number[];
  overrides?: T[];
}

export interface RowSeat<T extends Override> {
  seatNo: number;
  /** Nhãn riêng; null nghĩa là hiển thị `seatNo`. */
  label: string | null;
  blocked: BlockedReason | null;
  override: T | undefined;
}

/** Kiểm tra vị trí trong hàng và trả số ghế thực sự được tạo. */
export function checkRow(row: RowRules): number {
  const removed = distinctPositions(row.removed ?? [], row.seats);
  if (removed.size >= row.seats) throw invalidOverride();
  distinctPositions(row.gaps ?? [], row.seats - 1);
  const overrides = row.overrides ?? [];
  const touched = distinctPositions(
    overrides.map((item) => item.index),
    row.seats,
  );
  if ([...touched].some((index) => removed.has(index))) throw invalidOverride();
  // Chỉ có `index` thì không đổi gì: nhiều khả năng client gửi thiếu trường.
  if (overrides.some((item) => Object.keys(item).length < 2)) throw invalidOverride();
  return row.seats - removed.size;
}

/** Ghế thực tế của một hàng đã qua `checkRow`. Vị trí bị bỏ vẫn chiếm một số ghế. */
export function rowSeats<T extends Override>(row: RowRules<T>): RowSeat<T>[] {
  const numbers = seatNumbers(row.numbering, row.seats);
  const removed = new Set(row.removed);
  const overrides = new Map((row.overrides ?? []).map((item) => [item.index, item]));
  return numbers.flatMap((seatNo, offset) => {
    if (removed.has(offset + 1)) return [];
    const override = overrides.get(offset + 1);
    return [
      { seatNo, label: override?.label ?? null, blocked: override?.blocked ?? null, override },
    ];
  });
}

type NumberingRule = Exclude<z.infer<typeof numbering>, string>;
const PARITY: Record<"odd" | "even", NumberingRule> = {
  odd: { start: 1, step: 2 },
  even: { start: 2, step: 2 },
};

function seatNumbers(rule: RowRules["numbering"], count: number): number[] {
  const resolved: NumberingRule = typeof rule === "string" ? PARITY[rule] : (rule ?? {});
  const { start = 1, step = 1, skip = [] } = resolved;
  const skipped = new Set<number>(skip);
  const numbers: number[] = [];
  for (let value = start; numbers.length < count; value += step) {
    if (!skipped.has(value)) numbers.push(value);
  }
  return numbers;
}

function distinctPositions(values: number[], max: number): Set<number> {
  const unique = new Set(values);
  if (unique.size !== values.length || values.some((value) => value > max)) throw invalidOverride();
  return unique;
}

function invalidOverride() {
  return new ProblemException(
    "INVALID_SEAT_OVERRIDE",
    400,
    "Vị trí ghế bỏ, lối đi hoặc ngoại lệ trong hàng không hợp lệ",
  );
}
