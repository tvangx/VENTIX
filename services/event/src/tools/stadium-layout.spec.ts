import { randomUUID } from "node:crypto";
import { parseSeatMapLayout } from "../modules/organizer/seat-map.layout";
import { STADIUM_TIER_COUNT, stadiumLayout, stadiumTierSeats } from "./stadium-layout";

describe("seed stadium layout (ADR-0039)", () => {
  const classIds = Array.from({ length: STADIUM_TIER_COUNT }, () => randomUUID());

  it("passes server validation and maps every block to its stand mesh", () => {
    const { layout, seatCount } = parseSeatMapLayout(stadiumLayout(classIds));
    const blocks = layout.zones.flatMap((zone) =>
      zone.blocks.map((block) => ({ zone: zone.name, block: block.name })),
    );
    expect(layout.model_3d?.key).toBe("football-stadium");
    expect(layout.model_3d?.stands).toEqual(
      blocks.map(({ zone, block }) => ({ mesh: `stand_${block}`, zone, block })),
    );
    expect(blocks).toHaveLength(16 + 24 + 24 + 8);
    expect(seatCount).toBe(stadiumTierSeats().reduce((sum, seats) => sum + seats, 0));
  });

  it("gives each tier its own ticket class and seat count", () => {
    const layout = stadiumLayout(classIds);
    expect(stadiumTierSeats()).toEqual([3840, 4800, 8064, 1972]);
    layout.zones.forEach((zone, index) => {
      const rows = zone.blocks.flatMap((block) => block.rows);
      expect(new Set(rows.map((row) => row.ticket_class_id))).toEqual(new Set([classIds[index]]));
      expect(rows.reduce((sum, row) => sum + row.seats, 0)).toBe(stadiumTierSeats()[index]);
    });
  });

  it("rejects a wrong number of ticket classes", () => {
    expect(() => stadiumLayout(classIds.slice(1))).toThrow();
  });
});
