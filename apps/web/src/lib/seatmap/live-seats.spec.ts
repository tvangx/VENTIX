import { describe, expect, it } from "vitest";
import { seedEvents } from "@/mocks/seed";
import { mockPublicSeats, mockSeatMapLayout } from "@/mocks/seat-map";
import { buildGeometry } from "./geometry";
import type { SeatMapLayout } from "./layout";
import { applyDeltas, DeltaSchema, fromSnapshot } from "./live-status";
import { indexSeatIds } from "./seat-ids";

describe("trạng thái ghế realtime", () => {
  it("áp snapshot rồi delta; delta sau thắng delta trước", () => {
    const start = fromSnapshot({ sold: ["a"], held: ["b"], as_of: "" });
    const next = applyDeltas(start, ["S:b", "H:c", "H:d", "A:d"]);
    expect([...next]).toEqual([
      ["b", "sold"],
      ["a", "sold"],
      ["c", "held"],
    ]);
    expect(start.get("b")).toBe("held");
  });

  it("từ chối delta sai dạng", () => {
    expect(DeltaSchema.safeParse(["X:a"]).success).toBe(false);
  });
});

describe("ghép UUID ghế với vị trí", () => {
  it("mọi ghế của sự kiện 10.000 ghế đều có đúng một UUID", () => {
    const event = seedEvents[0];
    if (!event) throw new Error("seed rỗng");
    const layout = mockSeatMapLayout(event) as SeatMapLayout;
    const { idOf, keyOf } = indexSeatIds(layout, mockPublicSeats(event));
    const keys = buildGeometry(layout).seats.map((seat) => seat.key);
    expect(keys.filter((key) => !idOf.has(key))).toEqual([]);
    expect(keyOf.size).toBe(keys.length);
  });
});
