import { z } from "zod";
import type { SeatStatus } from "./selection";

// Dữ liệu của SSE `seat-stream` (T-204): một `snapshot` rồi các lô `delta`.

export const SnapshotSchema = z.object({
  sold: z.array(z.string()),
  held: z.array(z.string()),
  as_of: z.string(),
});
/** "H:<id>" đang giữ, "S:<id>" đã bán, "A:<id>" trống lại. */
export const DeltaSchema = z.array(z.string().regex(/^[HSA]:./));

/** Trạng thái theo UUID ghế; không có trong map nghĩa là còn trống. */
export type LiveStatus = ReadonlyMap<string, SeatStatus>;

export function fromSnapshot(snapshot: z.infer<typeof SnapshotSchema>): LiveStatus {
  return new Map<string, SeatStatus>([
    ...snapshot.held.map((id) => [id, "held"] as const),
    ...snapshot.sold.map((id) => [id, "sold"] as const),
  ]);
}

export function applyDeltas(status: LiveStatus, deltas: readonly string[]): LiveStatus {
  const next = new Map(status);
  for (const delta of deltas) {
    const id = delta.slice(2);
    if (delta.startsWith("A")) next.delete(id);
    else next.set(id, delta.startsWith("S") ? "sold" : "held");
  }
  return next;
}
