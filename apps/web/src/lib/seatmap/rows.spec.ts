import { describe, expect, it } from "vitest";
import { checkDraft, draftFromLayout } from "@/lib/organizer/seat-map-editor";
import { buildGeometry } from "./geometry";
import { parseLayout } from "./layout";
import { rowSeats } from "./rows";

const standard = "00000000-0000-4000-8000-000000000001";
const vip = "00000000-0000-4000-8000-000000000002";

const row = {
  label: "R",
  seats: 6,
  ticket_class_id: standard,
  numbering: { start: 101 },
  gaps: [3],
  removed: [2],
  overrides: [
    { index: 3, ticket_class_id: vip, label: "VIP-1" },
    { index: 4, blocked: "WHEELCHAIR" as const },
  ],
};
const raw = { zones: [{ name: "A", blocks: [{ name: "B", rows: [row] }] }] };
const classes = [
  { id: standard, name: "Standard", capacity: 3 },
  { id: vip, name: "VIP", capacity: 1 },
];

function layout() {
  const parsed = parseLayout(raw);
  if (!parsed) throw new Error("layout bị từ chối");
  return parsed;
}

describe("luật theo ghế (#115)", () => {
  it("đánh số theo vị trí giống event-service", () => {
    expect(rowSeats(row).map((s) => [s.seatNo, s.label, s.blocked])).toEqual([
      [101, null, null],
      [103, "VIP-1", null],
      [104, null, "WHEELCHAIR"],
      [105, null, null],
      [106, null, null],
    ]);
    expect(rowSeats({ ...row, numbering: "even", removed: [] }).map((s) => s.seatNo)).toEqual([
      2, 4, 6, 8, 10, 12,
    ]);
  });

  it("sơ đồ chỉ cho chọn ghế bán được, khóa theo số ghế thật", () => {
    const { seats } = buildGeometry(layout());
    expect(seats.map((s) => [s.key, s.ticketClassId, s.seatLabel])).toEqual([
      ["0:0:0:101", standard, null],
      ["0:0:0:103", vip, "VIP-1"],
      ["0:0:0:105", standard, null],
      ["0:0:0:106", standard, null],
    ]);
  });

  it("khối khóa hết ghế không làm hỏng khung sơ đồ", () => {
    const blocked = {
      zones: [
        {
          name: "A",
          blocks: [
            {
              name: "B",
              rows: [
                {
                  ...row,
                  seats: 1,
                  gaps: [],
                  removed: [],
                  overrides: [{ index: 1, blocked: "OTHER" }],
                },
              ],
            },
          ],
        },
      ],
    };
    const parsed = parseLayout(blocked);
    const { bounds } = buildGeometry(parsed!);
    expect(Object.values(bounds).every(Number.isFinite)).toBe(true);
  });

  it("wizard giữ nguyên luật khi lưu lại và đếm theo ghế bán được", () => {
    const result = checkDraft(draftFromLayout(layout()), classes);
    expect(result.issues).toEqual([]);
    expect(result.layout).toEqual(raw);
  });

  it("wizard báo lỗi khi rút ngắn hàng qua một vị trí đã chỉnh riêng", () => {
    const draft = draftFromLayout(layout());
    draft[0]!.khus[0]!.rows[0]!.seats = "3";
    expect(checkDraft(draft, classes).issues).toContainEqual(
      expect.objectContaining({ path: expect.objectContaining({ field: "seats" }) }),
    );
  });
});
