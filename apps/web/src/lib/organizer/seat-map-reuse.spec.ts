import { describe, expect, it } from "vitest";
import type { SeatMapLayout } from "@/lib/seatmap/layout";
import { classesUsed, remapLayout, suggestMapping, type ReuseClass } from "./seat-map-reuse";

const OLD_VIP = "31000000-0000-4000-8000-000000000001";
const OLD_STD = "31000000-0000-4000-8000-000000000002";
const OLD_GA1 = "31000000-0000-4000-8000-000000000003";
const OLD_GA2 = "31000000-0000-4000-8000-000000000004";
const NEW_VIP = "31000000-0000-4000-8000-000000000011";
const NEW_ECO = "31000000-0000-4000-8000-000000000012";
const NEW_GA = "31000000-0000-4000-8000-000000000013";

const SOURCE: ReuseClass[] = [
  { id: OLD_STD, name: "Standard", kind: "SEATED" },
  { id: OLD_VIP, name: "VIP", kind: "SEATED" },
  { id: OLD_GA1, name: "Fanzone", kind: "GA" },
  { id: OLD_GA2, name: "Standing", kind: "GA" },
];
const TARGET: ReuseClass[] = [
  { id: NEW_ECO, name: "Economy", kind: "SEATED" },
  { id: NEW_VIP, name: " vip ", kind: "SEATED" },
  { id: NEW_GA, name: "Standing", kind: "GA" },
];

const LAYOUT: SeatMapLayout = {
  canvas: { width: 400, height: 300 },
  stage: { shape: "rect", x: 100, y: 10, width: 200, height: 40 },
  zones: [
    {
      name: "A",
      blocks: [
        {
          name: "A1",
          rows: [
            { label: "1", seats: 4, ticket_class_id: OLD_VIP },
            { label: "2", seats: 6, ticket_class_id: OLD_STD },
          ],
          position: { shape: "rect", x: 20, y: 200, width: 120, height: 60, rotation: 15 },
        },
      ],
    },
  ],
  ga_areas: [
    {
      name: "Fanzone",
      ticket_class_id: OLD_GA1,
      position: { shape: "ellipse", x: 200, y: 100, width: 100, height: 60 },
    },
    {
      name: "Standing",
      ticket_class_id: OLD_GA2,
      position: {
        shape: {
          polygon: [
            [0, 0],
            [50, 0],
            [0, 50],
          ],
        },
      },
    },
  ],
};

describe("dùng lại sơ đồ của sự kiện khác", () => {
  it("chỉ liệt kê hạng sơ đồ nguồn dùng; hạng đã xóa vẫn hiện để ghép", () => {
    const deleted = "31000000-0000-4000-8000-0000000000ff";
    const layout: SeatMapLayout = {
      zones: [
        {
          name: "A",
          blocks: [{ name: "A1", rows: [{ label: "1", seats: 1, ticket_class_id: deleted }] }],
        },
      ],
      ga_areas: [{ name: "Fanzone", ticket_class_id: OLD_GA1 }],
    };
    expect(classesUsed(layout, SOURCE)).toEqual([
      { id: deleted, name: "Hạng đã xóa", kind: "SEATED" },
      { id: OLD_GA1, name: "Fanzone", kind: "GA" },
    ]);
  });

  it("ghép cùng loại: trùng tên (không phân biệt hoa thường, khoảng trắng) trước, còn lại theo thứ tự", () => {
    const mapping = suggestMapping(SOURCE, TARGET);
    expect(mapping.get(OLD_VIP)).toBe(NEW_VIP);
    expect(mapping.get(OLD_STD)).toBe(NEW_ECO);
    // Khu đứng: "Standing" trùng tên; "Fanzone" hết hạng đích thì bỏ qua (không ghép trùng).
    expect(mapping.get(OLD_GA2)).toBe(NEW_GA);
    expect(mapping.get(OLD_GA1)).toBeNull();
  });

  it("đổi hạng, giữ vị trí/sân khấu; khu đứng bỏ qua thì bỏ, hàng bỏ qua để trống hạng", () => {
    const mapping = new Map<string, string | null>([
      [OLD_VIP, NEW_VIP],
      [OLD_STD, null],
      [OLD_GA1, NEW_GA],
      [OLD_GA2, NEW_GA],
    ]);
    const result = remapLayout(LAYOUT, mapping);
    expect(result.canvas).toEqual(LAYOUT.canvas);
    expect(result.stage).toEqual(LAYOUT.stage);
    expect(result.zones[0]?.blocks[0]).toEqual({
      ...LAYOUT.zones[0]?.blocks[0],
      rows: [
        { label: "1", seats: 4, ticket_class_id: NEW_VIP },
        { label: "2", seats: 6, ticket_class_id: "" },
      ],
    });
    // Hai khu đứng nguồn cùng ghép vào một hạng: chỉ giữ khu đầu (mỗi hạng đứng một khu).
    expect(result.ga_areas).toEqual([{ ...LAYOUT.ga_areas?.[0], ticket_class_id: NEW_GA }]);
  });

  it("giữ mô hình 3D của sơ đồ nguồn", () => {
    const model_3d = {
      key: "football-stadium",
      stands: [{ mesh: "stand_101", zone: "A", block: "A1" }],
    };
    expect(remapLayout({ ...LAYOUT, model_3d }, new Map()).model_3d).toEqual(model_3d);
    expect(remapLayout(LAYOUT, new Map())).not.toHaveProperty("model_3d");
  });
});
