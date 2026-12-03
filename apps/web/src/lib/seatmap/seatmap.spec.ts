import { describe, expect, it } from "vitest";
import { seedEvents } from "@/mocks/seed";
import { mockSeatMapLayout } from "@/mocks/seat-map";
import {
  buildGeometry,
  GA_DEPTH,
  ROW_SPACING,
  SEAT_RADIUS,
  SEAT_SPACING,
  seatKey,
  STAGE_RADIUS,
  type SeatPoint,
} from "./geometry";
import { textOn } from "./colors";
import { SeatIndex } from "./hit-test";
import { parseLayout, type SeatMapLayout } from "./layout";
import { toggleSeat, type SeatStatus } from "./selection";

const CLASS_A = "31000000-0000-4000-8000-000000000011";
const CLASS_B = "31000000-0000-4000-8000-000000000012";

const SMALL: SeatMapLayout = {
  zones: [
    {
      name: "Block A",
      blocks: [
        { name: "A1", rows: [{ label: "A", seats: 3, ticket_class_id: CLASS_A }] },
        {
          name: "A2",
          rows: [
            { label: "A", seats: 2, ticket_class_id: CLASS_A },
            { label: "B", seats: 4, ticket_class_id: CLASS_B },
          ],
        },
      ],
    },
    {
      name: "Block B",
      blocks: [{ name: "B1", rows: [{ label: "A", seats: 5, ticket_class_id: CLASS_B }] }],
    },
  ],
};

function bigLayout(): SeatMapLayout {
  const event = seedEvents.find((item) => item.slug === "song-am-live-2026");
  const layout = event ? mockSeatMapLayout(event) : null;
  if (!layout) throw new Error("seed thiếu Sóng Âm");
  return layout;
}

describe("parse layout", () => {
  it("nhận layout đúng định dạng event-service, từ chối dạng sai", () => {
    expect(parseLayout(SMALL)).toEqual(SMALL);
    expect(parseLayout(null)).toBeNull();
    expect(parseLayout({ zones: [] })).toBeNull();
    expect(
      parseLayout({
        zones: [
          {
            name: "X",
            blocks: [{ name: "Y", rows: [{ label: "A", seats: 0, ticket_class_id: CLASS_A }] }],
          },
        ],
      }),
    ).toBeNull();
  });
});

describe("dàn sơ đồ", () => {
  it("đủ số ghế, khóa duy nhất, đúng hàng/số ghế/hạng vé", () => {
    const geo = buildGeometry(SMALL);
    expect(geo.seats).toHaveLength(14);
    expect(new Set(geo.seats.map((s) => s.key)).size).toBe(14);
    const seat = geo.seats.find((s) => s.key === seatKey(0, 1, 1, 4));
    expect(seat).toMatchObject({
      rowLabel: "B",
      seatNo: 4,
      ticketClassId: CLASS_B,
      zone: 0,
      block: 1,
    });
    expect(geo.blocks.map((b) => [b.name, b.end - b.start])).toEqual([
      ["A1", 3],
      ["A2", 6],
      ["B1", 5],
    ]);
    expect(geo.zones.map((z) => [z.name, z.seatCount])).toEqual([
      ["Block A", 9],
      ["Block B", 5],
    ]);
  });

  it("ghế nằm phía trên sân khấu, block sau xa sân khấu hơn block trước", () => {
    const geo = buildGeometry(SMALL);
    expect(geo.seats.every((s) => s.y < 0)).toBe(true);
    const dist = (zone: number) =>
      Math.min(...geo.seats.filter((s) => s.zone === zone).map((s) => Math.hypot(s.x, s.y)));
    const far = (zone: number) =>
      Math.max(...geo.seats.filter((s) => s.zone === zone).map((s) => Math.hypot(s.x, s.y)));
    expect(dist(1)).toBeGreaterThan(far(0));
    expect(dist(0)).toBeGreaterThan(STAGE_RADIUS);
  });

  it("sân khấu là nửa tròn phía trên trục x (hướng về ghế), chữ “Sân khấu” nằm trong", () => {
    const stage = buildGeometry(SMALL).stage;
    expect(stage?.shape).toMatchObject({
      kind: "arc",
      startAngle: -Math.PI / 2,
      endAngle: Math.PI / 2,
    });
    expect(stage?.bounds).toEqual({
      minX: -STAGE_RADIUS,
      minY: -STAGE_RADIUS,
      maxX: STAGE_RADIUS,
      maxY: 0,
    });
    const center = stage?.center ?? { x: NaN, y: NaN };
    expect(center.y).toBeLessThan(0);
    expect(Math.hypot(center.x, center.y)).toBeLessThan(STAGE_RADIUS);
  });

  it("10.000 ghế: không ghế nào chồng lên nhau và dựng nhanh", () => {
    const layout = bigLayout();
    const started = performance.now();
    const geo = buildGeometry(layout);
    const elapsed = performance.now() - started;
    expect(geo.seats).toHaveLength(10_000);
    // Ngưỡng rộng để không chập chờn trên CI; thực tế vài chục ms.
    expect(elapsed).toBeLessThan(500);
    const index = new SeatIndex(geo.seats);
    // Mỗi ghế: ghế gần nhất trong 2 lần bán kính phải là chính nó → không ghế nào đè lên ghế khác.
    for (const seat of geo.seats) {
      expect(index.nearest(seat.x, seat.y, SEAT_RADIUS * 2)?.key).toBe(seat.key);
    }
    // Hai ghế liền kề cách nhau SEAT_SPACING theo cung; đo theo dây cung nên ngắn hơn rất ít.
    const [a, b] = geo.seats;
    expect(a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0).toBeCloseTo(SEAT_SPACING, 1);
  });
});

describe("khu đứng (ga_areas)", () => {
  const GA_1 = "31000000-0000-4000-8000-000000000021";
  const GA_2 = "31000000-0000-4000-8000-000000000022";
  const withGa: SeatMapLayout = {
    ...SMALL,
    ga_areas: [
      { name: "Fanzone trái", ticket_class_id: GA_1 },
      { name: "Fanzone phải", ticket_class_id: GA_2 },
    ],
  };

  it("vẽ mỗi khu đứng một mảng liền sát sân khấu, ghế lùi ra sau", () => {
    const plain = buildGeometry(SMALL);
    const geo = buildGeometry(withGa);
    expect(geo.gaAreas.map((a) => [a.name, a.ticketClassId])).toEqual([
      ["Fanzone trái", GA_1],
      ["Fanzone phải", GA_2],
    ]);
    const [leftArea, rightArea] = geo.gaAreas;
    const left = leftArea?.shape;
    const right = rightArea?.shape;
    if (!leftArea || !rightArea || left?.kind !== "arc" || right?.kind !== "arc") {
      throw new Error("thiếu khu đứng dạng cung");
    }
    expect(left.innerRadius).toBeGreaterThan(STAGE_RADIUS);
    expect(left.outerRadius - left.innerRadius).toBe(GA_DEPTH);
    // Trái sang phải, không chồng nhau.
    expect(left.endAngle).toBeLessThan(right.startAngle);
    expect(leftArea.center.x).toBeLessThan(0);
    expect(rightArea.center.x).toBeGreaterThan(0);
    // Mọi ghế nằm sau dải khu đứng; số ghế không đổi.
    const nearest = Math.min(...geo.seats.map((s) => Math.hypot(s.x, s.y)));
    expect(nearest).toBeGreaterThan(left.outerRadius);
    expect(geo.seats).toHaveLength(plain.seats.length);
    // Khung nhìn chứa cả khu đứng.
    expect(geo.bounds.minX).toBeLessThanOrEqual(leftArea.bounds.minX);
    expect(geo.bounds.maxX).toBeGreaterThanOrEqual(rightArea.bounds.maxX);
  });

  it("layout chỉ có khu đứng vẫn dựng được sơ đồ", () => {
    const geo = buildGeometry({
      zones: [],
      ga_areas: [{ name: "Khu đứng", ticket_class_id: GA_1 }],
    });
    expect(geo.seats).toHaveLength(0);
    expect(geo.zones).toHaveLength(0);
    expect(geo.gaAreas).toHaveLength(1);
    expect(geo.bounds.minY).toBeLessThan(-STAGE_RADIUS);
  });

  it("không có khu đứng thì sơ đồ như cũ", () => {
    expect(buildGeometry(SMALL).gaAreas).toEqual([]);
    expect(buildGeometry({ ...SMALL, ga_areas: [] }).seats).toEqual(buildGeometry(SMALL).seats);
  });

  it("chữ tên khu tương phản với màu hạng vé", () => {
    expect(textOn("#a7e8c5")).toBe("#1c1c20");
    expect(textOn("#11804a")).toBe("#ffffff");
  });
});

describe("sơ đồ theo vị trí (issue #106)", () => {
  const GA = "31000000-0000-4000-8000-000000000021";
  // Sân khấu ở trên; Khu A1 hình chữ nhật dưới sân khấu; khu đứng elip bên phải.
  const PLACED: SeatMapLayout = {
    canvas: { width: 1000, height: 800 },
    stage: { shape: "rect", x: 300, y: 20, width: 400, height: 80 },
    zones: [
      {
        name: "Block A",
        blocks: [
          {
            name: "A1",
            position: { shape: "rect", x: 300, y: 200, width: 400, height: 200 },
            rows: [
              { label: "A", seats: 10, ticket_class_id: CLASS_A },
              { label: "B", seats: 10, ticket_class_id: CLASS_A },
              { label: "C", seats: 8, ticket_class_id: CLASS_B },
            ],
          },
        ],
      },
    ],
    ga_areas: [
      {
        name: "Fanzone",
        ticket_class_id: GA,
        position: { shape: "ellipse", x: 750, y: 200, width: 200, height: 200 },
      },
    ],
  };
  const rowOf = (seats: SeatPoint[], row: number) => seats.filter((s) => s.row === row);
  const avg = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;

  it("parse giữ canvas, sân khấu và vị trí; vị trí sai dạng thì bỏ qua thay vì hỏng cả sơ đồ", () => {
    expect(parseLayout(PLACED)).toEqual(PLACED);
    const broken = parseLayout({ ...PLACED, stage: { shape: "triangle" } });
    expect(broken).not.toBeNull();
    expect(broken?.stage).toBeUndefined();
  });

  it("vẽ theo vị trí: ghế nằm trong Khu, hàng đầu gần sân khấu, ghế 1 bên trái", () => {
    const geo = buildGeometry(PLACED);
    expect(geo.placed).toBe(true);
    expect(geo.seats).toHaveLength(28);
    const outline = geo.blocks[0]?.outline;
    if (outline?.kind !== "rect") throw new Error("thiếu viền Khu");
    for (const seat of geo.seats) {
      expect(seat.x).toBeGreaterThan(outline.x);
      expect(seat.x).toBeLessThan(outline.x + outline.width);
      expect(seat.y).toBeGreaterThan(outline.y);
      expect(seat.y).toBeLessThan(outline.y + outline.height);
    }
    // Sân khấu ở trên (y nhỏ): hàng A có y nhỏ nhất.
    const ys = [0, 1, 2].map((row) => avg(rowOf(geo.seats, row).map((s) => s.y)));
    expect(ys[0]).toBeLessThan(ys[1] ?? 0);
    expect(ys[1]).toBeLessThan(ys[2] ?? 0);
    // Nhìn từ khán đài về sân khấu (hướng lên), bên trái là x nhỏ hơn.
    const rowA = rowOf(geo.seats, 0);
    expect(rowA[0]?.seatNo).toBe(1);
    expect(rowA[0]?.x ?? 0).toBeLessThan(rowA[1]?.x ?? 0);
    // Khu đứng và sân khấu dùng hình của layout.
    expect(geo.gaAreas[0]?.shape.kind).toBe("ellipse");
    expect(geo.stage?.shape.kind).toBe("rect");
  });

  it("ghế không chồng nhau: Khu chật nhất có ghế cách đúng SEAT_SPACING", () => {
    const geo = buildGeometry(PLACED);
    const [a, b] = rowOf(geo.seats, 0);
    const gap = a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
    const rowGap = Math.abs(
      avg(rowOf(geo.seats, 1).map((s) => s.y)) - avg(rowOf(geo.seats, 0).map((s) => s.y)),
    );
    expect(Math.min(gap / SEAT_SPACING, rowGap / ROW_SPACING)).toBeCloseTo(1, 5);
    expect(gap).toBeGreaterThanOrEqual(SEAT_SPACING - 1e-9);
    expect(rowGap).toBeGreaterThanOrEqual(ROW_SPACING - 1e-9);
  });

  it("sân khấu bên trái Khu thì hàng xếp dọc, hàng đầu sát cạnh trái", () => {
    const geo = buildGeometry({
      ...PLACED,
      stage: { shape: "rect", x: 20, y: 200, width: 80, height: 200 },
    });
    const xs = [0, 1, 2].map((row) => avg(rowOf(geo.seats, row).map((s) => s.x)));
    expect(xs[0]).toBeLessThan(xs[1] ?? 0);
    expect(xs[1]).toBeLessThan(xs[2] ?? 0);
    // Cùng một hàng thì cùng x.
    const rowA = rowOf(geo.seats, 0);
    expect(new Set(rowA.map((s) => s.x.toFixed(6))).size).toBe(1);
  });

  it("Khu xoay 90° quanh tâm: tâm ghế giữ nguyên, khung thành đứng", () => {
    const rotated = structuredClone(PLACED);
    const khu = rotated.zones[0]?.blocks[0];
    if (!khu) throw new Error("thiếu Khu");
    khu.position = { shape: "rect", x: 300, y: 200, width: 400, height: 200, rotation: 90 };
    const plain = buildGeometry(PLACED);
    const geo = buildGeometry(rotated);
    const spread = (g: typeof geo, axis: "x" | "y") =>
      Math.max(...g.seats.map((s) => s[axis])) - Math.min(...g.seats.map((s) => s[axis]));
    expect(spread(geo, "y")).toBeGreaterThan(spread(geo, "x"));
    expect(spread(plain, "x")).toBeGreaterThan(spread(plain, "y"));
    // Tâm khung (500, 300) đơn vị canvas; cùng hệ số phóng vì kích thước Khu không đổi.
    const box = geo.blocks[0]?.outline;
    if (box?.kind !== "rect") throw new Error("thiếu viền Khu");
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    const seatBox = geo.blocks[0]?.bounds;
    if (!seatBox) throw new Error("thiếu Khu");
    expect((seatBox.minY + seatBox.maxY) / 2).toBeCloseTo(cy, 0);
    expect(Math.abs((seatBox.minX + seatBox.maxX) / 2 - cx)).toBeLessThan(box.height / 2);
  });

  it("polygon: mỗi hàng nằm trong dây cung, hàng sau hẹp lại theo hình", () => {
    const geo = buildGeometry({
      ...PLACED,
      zones: [
        {
          name: "Block A",
          blocks: [
            {
              name: "A1",
              // Tam giác đỉnh ở dưới: hàng sau (xa sân khấu) hẹp dần.
              position: {
                shape: {
                  polygon: [
                    [300, 200],
                    [700, 200],
                    [500, 600],
                  ],
                },
              },
              rows: [
                { label: "A", seats: 10, ticket_class_id: CLASS_A },
                { label: "B", seats: 4, ticket_class_id: CLASS_A },
              ],
            },
          ],
        },
      ],
    });
    expect(geo.seats).toHaveLength(14);
    const spanOf = (row: number) => {
      const xs = rowOf(geo.seats, row).map((s) => s.x);
      return Math.max(...xs) - Math.min(...xs);
    };
    expect(spanOf(1)).toBeLessThan(spanOf(0));
    const box = geo.blocks[0]?.bounds;
    if (!box) throw new Error("thiếu Khu");
    for (const seat of geo.seats) {
      expect(seat.x).toBeGreaterThanOrEqual(box.minX);
      expect(seat.x).toBeLessThanOrEqual(box.maxX);
    }
  });

  it("thiếu canvas hoặc thiếu vị trí một Khu thì tự xếp vòng cung như cũ", () => {
    const noCanvas = structuredClone(PLACED);
    delete noCanvas.canvas;
    expect(buildGeometry(noCanvas).placed).toBe(false);
    const partial = structuredClone(PLACED);
    const area = partial.ga_areas?.[0];
    if (area) delete area.position;
    const geo = buildGeometry(partial);
    expect(geo.placed).toBe(false);
    expect(geo.stage?.shape.kind).toBe("arc");
    expect(geo.blocks.every((b) => b.outline === null)).toBe(true);
  });

  it("mã ghế không đổi giữa hai chế độ (giữ chỗ/booking dựa vào mã)", () => {
    const arc = structuredClone(PLACED);
    delete arc.canvas;
    const keys = (layout: SeatMapLayout) => buildGeometry(layout).seats.map((s) => s.key);
    expect(keys(PLACED)).toEqual(keys(arc));
  });

  it("layout chỉ có khu đứng có vị trí vẫn vẽ được", () => {
    const geo = buildGeometry({ ...PLACED, zones: [] });
    expect(geo.placed).toBe(true);
    expect(geo.seats).toHaveLength(0);
    expect(geo.gaAreas).toHaveLength(1);
  });
});

describe("tra ghế theo điểm bấm", () => {
  const geo = buildGeometry(SMALL);
  const index = new SeatIndex(geo.seats);
  const seat = geo.seats[4];

  it("trúng tâm, lệch trong bán kính, trượt ra ngoài", () => {
    if (!seat) throw new Error("thiếu ghế");
    expect(index.nearest(seat.x, seat.y, SEAT_RADIUS)?.key).toBe(seat.key);
    expect(index.nearest(seat.x + 3, seat.y - 2, SEAT_RADIUS)?.key).toBe(seat.key);
    expect(index.nearest(0, 0, SEAT_RADIUS)).toBeNull();
    expect(index.nearest(seat.x + 50, seat.y, SEAT_RADIUS)).toBeNull();
  });

  it("vùng chạm rộng hơn khoảng cách ghế vẫn chọn ghế gần nhất", () => {
    if (!seat) throw new Error("thiếu ghế");
    expect(index.nearest(seat.x + 1, seat.y, SEAT_SPACING * 3)?.key).toBe(seat.key);
  });
});

describe("chọn ghế", () => {
  const none = new Map<string, SeatStatus>();

  it("thêm, bỏ chọn, giữ thứ tự chọn", () => {
    let selected: string[] = [];
    for (const key of ["a", "b"]) {
      const result = toggleSeat(selected, key, 4, none);
      if (!result.ok) throw new Error(result.reason);
      selected = result.selected;
    }
    expect(selected).toEqual(["a", "b"]);
    expect(toggleSeat(selected, "a", 4, none)).toEqual({ ok: true, selected: ["b"] });
  });

  it("không vượt giới hạn, không chọn ghế đã bán/đang giữ, không chọn khi chưa mở bán", () => {
    expect(toggleSeat(["a", "b"], "c", 2, none)).toEqual({ ok: false, reason: "LIMIT_REACHED" });
    const statuses = new Map<string, SeatStatus>([
      ["s", "sold"],
      ["h", "held"],
    ]);
    expect(toggleSeat([], "s", 4, statuses)).toEqual({ ok: false, reason: "UNAVAILABLE" });
    expect(toggleSeat([], "h", 4, statuses)).toEqual({ ok: false, reason: "UNAVAILABLE" });
    expect(toggleSeat([], "a", 0, none)).toEqual({ ok: false, reason: "SELECTION_CLOSED" });
  });

  it("đã chọn rồi thì vẫn bỏ chọn được kể cả khi tới giới hạn", () => {
    expect(toggleSeat(["a", "b"], "b", 2, none)).toEqual({ ok: true, selected: ["a"] });
  });
});
