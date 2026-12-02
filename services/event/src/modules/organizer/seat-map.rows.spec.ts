import { parseSeatMapLayout, seatClassIdsOf } from "./seat-map.layout";
import { rowSeats } from "./seat-map.rows";

const standard = "00000000-0000-4000-8000-000000000001";
const vip = "00000000-0000-4000-8000-000000000002";

function layout(row: object) {
  return {
    zones: [
      {
        name: "A",
        blocks: [{ name: "B", rows: [{ label: "R", ticket_class_id: standard, ...row }] }],
      },
    ],
  };
}

const parsedRow = (row: object) =>
  parseSeatMapLayout(layout(row)).layout.zones[0].blocks[0].rows[0];
const numbers = (row: object) => rowSeats(parsedRow(row)).map((seat) => seat.seatNo);

describe("per-seat row rules (#115)", () => {
  it("numbers seats 1..n by default", () => {
    expect(numbers({ seats: 3 })).toEqual([1, 2, 3]);
  });

  it.each([
    ["odd", [1, 3, 5]],
    ["even", [2, 4, 6]],
    [{ start: 101 }, [101, 102, 103]],
    [{ start: 11, step: 2, skip: [13] }, [11, 15, 17]],
    [{ skip: [2] }, [1, 3, 4]],
  ])("applies numbering %j", (numbering, expected) => {
    expect(numbers({ seats: 3, numbering })).toEqual(expected);
  });

  it("drops removed positions but keeps the numbers of the others", () => {
    expect(numbers({ seats: 4, removed: [2] })).toEqual([1, 3, 4]);
    expect(parseSeatMapLayout(layout({ seats: 4, removed: [2] })).seatCount).toBe(3);
  });

  it("applies class, label and blocked overrides by position", () => {
    const row = parsedRow({
      seats: 3,
      numbering: "odd",
      overrides: [
        { index: 2, ticket_class_id: vip, label: "5A" },
        { index: 3, blocked: "WHEELCHAIR", offset: [0, 4] },
      ],
    });
    expect(
      rowSeats(row).map((s) => [s.seatNo, s.label, s.blocked, s.override?.ticket_class_id]),
    ).toEqual([
      [1, null, null, undefined],
      [3, "5A", null, vip],
      [5, null, "WHEELCHAIR", undefined],
    ]);
    expect(seatClassIdsOf(parseSeatMapLayout(layout({ ...row })).layout)).toEqual([standard, vip]);
  });

  it("accepts gaps between positions without changing seats", () => {
    expect(numbers({ seats: 4, gaps: [1, 3] })).toEqual([1, 2, 3, 4]);
  });

  it.each([
    ["removed outside the row", { seats: 3, removed: [4] }],
    ["removed twice", { seats: 3, removed: [1, 1] }],
    ["every seat removed", { seats: 2, removed: [1, 2] }],
    ["gap after the last seat", { seats: 3, gaps: [3] }],
    ["gap twice", { seats: 3, gaps: [1, 1] }],
    ["override outside the row", { seats: 3, overrides: [{ index: 4, blocked: "RESERVED" }] }],
    [
      "override twice",
      {
        seats: 3,
        overrides: [
          { index: 1, blocked: "RESERVED" },
          { index: 1, label: "X" },
        ],
      },
    ],
    [
      "override on a removed seat",
      { seats: 3, removed: [1], overrides: [{ index: 1, label: "X" }] },
    ],
    ["override that changes nothing", { seats: 3, overrides: [{ index: 1 }] }],
  ])("rejects %s", (_name, row) => {
    expect(() => parseSeatMapLayout(layout(row))).toThrow(
      expect.objectContaining({ code: "INVALID_SEAT_OVERRIDE" }),
    );
  });

  it.each([
    [{ seats: 3, overrides: [{ index: 1, label: "3" }] }],
    [
      {
        seats: 3,
        overrides: [
          { index: 1, label: "X" },
          { index: 2, label: "X" },
        ],
      },
    ],
  ])("rejects two seats showing the same label: %j", (row) => {
    expect(() => parseSeatMapLayout(layout(row))).toThrow(
      expect.objectContaining({ code: "DUPLICATE_SEAT_MAP_LABEL" }),
    );
  });

  it.each([
    [{ seats: 3, numbering: "prime" }],
    [{ seats: 3, numbering: { start: 0 } }],
    [{ seats: 3, overrides: [{ index: 1, blocked: "BROKEN" }] }],
    [{ seats: 3, overrides: [{ index: 1, label: "X".repeat(17) }] }],
    [{ seats: 3, overrides: [{ index: 1, blocked: "OTHER", extra: 1 }] }],
  ])("rejects malformed row rules: %j", (row) => {
    expect(() => parseSeatMapLayout(layout(row))).toThrow(
      expect.objectContaining({ code: "INVALID_SEAT_MAP" }),
    );
  });
});
