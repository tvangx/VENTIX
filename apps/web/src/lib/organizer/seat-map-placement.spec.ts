import { describe, expect, it } from "vitest";
import { z } from "zod";
import { buildGeometry } from "@/lib/seatmap/geometry";
import {
  BoxPlacementSchema,
  CanvasSchema,
  PolygonPlacementSchema,
  type Placement,
  type SeatMapLayout,
} from "@/lib/seatmap/layout";
import { checkDraft, draftFromLayout, gaDraftFrom, withoutPlacement } from "./seat-map-editor";
import {
  addVertex,
  applyPreset,
  flipPlacement,
  rotatePlacement,
  flipPolygon,
  PRESETS,
  rotatePolygon,
  autoPlace,
  clampPlacement,
  convertShape,
  getPlacement,
  khuId,
  placementBox,
  removeVertex,
  resizeCanvas,
  setBox,
  setPlacement,
  toggleStage,
  type PlacementState,
} from "./seat-map-placement";

const VIP = "31000000-0000-4000-8000-000000000011";
const STD = "31000000-0000-4000-8000-000000000012";
const GA = "31000000-0000-4000-8000-000000000013";
const CLASSES = [
  { id: VIP, name: "VIP", capacity: 30 },
  { id: STD, name: "Standard", capacity: 40 },
];

const LAYOUT: SeatMapLayout = {
  zones: [
    {
      name: "A",
      blocks: [
        {
          name: "A1",
          rows: [
            { label: "1", seats: 10, ticket_class_id: VIP },
            { label: "2", seats: 20, ticket_class_id: VIP },
          ],
        },
        { name: "A2", rows: [{ label: "1", seats: 20, ticket_class_id: STD }] },
      ],
    },
    {
      name: "B",
      blocks: [{ name: "B1", rows: [{ label: "1", seats: 20, ticket_class_id: STD }] }],
    },
  ],
  ga_areas: [{ name: "Fanzone", ticket_class_id: GA }],
};

function fresh(): PlacementState {
  return {
    draft: draftFromLayout(LAYOUT),
    gaAreas: gaDraftFrom(LAYOUT, [{ id: GA, name: "GA" }]),
    frame: {},
  };
}

function layoutOf(state: PlacementState): SeatMapLayout {
  const result = checkDraft(state.draft, CLASSES, state.gaAreas, state.frame);
  expect(result.issues).toEqual([]);
  if (!result.layout) throw new Error("không ra layout");
  return result.layout;
}

/** Ràng buộc server (PR #113): khung trước xoay hoặc mọi đỉnh nằm trong canvas, polygon `.strict()`. */
const Strict = z.union([BoxPlacementSchema.strict(), PolygonPlacementSchema.strict()]);
function insideCanvas(p: Placement, canvas: { width: number; height: number }): boolean {
  expect(Strict.safeParse(p).success).toBe(true);
  const box = placementBox(p);
  return (
    box.x >= 0 &&
    box.y >= 0 &&
    box.x + box.width <= canvas.width &&
    box.y + box.height <= canvas.height
  );
}

function allPlacements(state: PlacementState): Placement[] {
  return [
    ...state.draft.flatMap((b) => b.khus.map((k) => k.position)),
    ...state.gaAreas.map((a) => a.position),
    state.frame.stage,
  ].filter((p): p is Placement => p !== undefined);
}

describe("tự đặt vị trí (issue #106, trình kéo thả)", () => {
  it("sơ đồ mới: có canvas, sân khấu, mọi khu có vị trí hợp lệ, không chồng nhau", () => {
    const state = autoPlace(fresh());
    const canvas = state.frame.canvas;
    if (!canvas) throw new Error("thiếu canvas");
    expect(CanvasSchema.safeParse(canvas).success).toBe(true);
    expect(state.frame.stage).toBeDefined();
    const all = allPlacements(state);
    expect(all).toHaveLength(5);
    for (const p of all) expect(insideCanvas(p, canvas)).toBe(true);
    const boxes = all.map(placementBox);
    boxes.forEach((a, i) =>
      boxes.slice(i + 1).forEach((b) => {
        const overlap =
          a.x < b.x + b.width &&
          b.x < a.x + a.width &&
          a.y < b.y + b.height &&
          b.y < a.y + a.height;
        expect(overlap).toBe(false);
      }),
    );
  });

  it("thứ tự giống sơ đồ vòng cung: sân khấu trên cùng, khu đứng, rồi Block đầu trước Block sau", () => {
    const state = autoPlace(fresh());
    const y = (p: Placement | undefined) => (p ? placementBox(p).y : NaN);
    const [a, b] = state.draft;
    expect(y(state.frame.stage)).toBeLessThan(y(state.gaAreas[0]?.position));
    expect(y(state.gaAreas[0]?.position)).toBeLessThan(y(a?.khus[0]?.position));
    expect(y(a?.khus[0]?.position)).toBeLessThan(y(b?.khus[0]?.position));
    // Hai Khu của một Block cùng hàng, Khu đầu bên trái.
    const a1 = placementBox(a?.khus[0]?.position ?? { shape: { polygon: [] } });
    const a2 = placementBox(a?.khus[1]?.position ?? { shape: { polygon: [] } });
    expect(a1.x + a1.width).toBeLessThan(a2.x);
  });

  it("layout tự đặt qua được kiểm tra, viewer vẽ theo vị trí, khóa ghế không đổi", () => {
    const state = autoPlace(fresh());
    const layout = layoutOf(state);
    const placed = buildGeometry(layout);
    expect(placed.placed).toBe(true);
    const arc = buildGeometry(LAYOUT);
    expect(placed.seats.map((s) => s.key)).toEqual(arc.seats.map((s) => s.key));
  });

  it("đã có vị trí: giữ nguyên phần cũ, Khu mới xếp bên dưới", () => {
    const state = autoPlace(fresh());
    const before = allPlacements(state);
    const [a] = state.draft;
    if (!a) throw new Error("thiếu block");
    const added: PlacementState = {
      ...state,
      draft: [
        { ...a, khus: [...a.khus, { key: "moi", name: "A3", rows: a.khus[0]?.rows ?? [] }] },
        ...state.draft.slice(1),
      ],
    };
    const next = autoPlace(added);
    expect(allPlacements(next).filter((p) => before.includes(p))).toHaveLength(before.length);
    const bottom = Math.max(...before.map((p) => placementBox(p).y + placementBox(p).height));
    const fresh3 = getPlacement(next, "khu:moi");
    if (!fresh3 || !next.frame.canvas) throw new Error("chưa đặt vị trí cho khu mới");
    expect(placementBox(fresh3).y).toBeGreaterThan(bottom);
    expect(insideCanvas(fresh3, next.frame.canvas)).toBe(true);
  });

  it("bỏ vị trí rồi tự đặt lại từ đầu: như sơ đồ mới", () => {
    const state = autoPlace(fresh());
    const cleared = { ...withoutPlacement(state.draft, state.gaAreas), frame: {} };
    expect(allPlacements(autoPlace(cleared))).toHaveLength(5);
  });
});

describe("sửa vị trí", () => {
  const canvas = { width: 400, height: 300 };

  it("kẹp vào canvas: khung (trước xoay) không vượt, polygon dời vào trong", () => {
    expect(
      clampPlacement(
        { shape: "rect", x: 350, y: -20, width: 100, height: 50, rotation: 400 },
        canvas,
      ),
    ).toEqual({ shape: "rect", x: 300, y: 0, width: 100, height: 50, rotation: 40 });
    expect(
      clampPlacement({ shape: "ellipse", x: 0, y: 0, width: 900, height: 50 }, canvas),
    ).toMatchObject({ x: 0, width: 400 });
    expect(
      clampPlacement(
        {
          shape: {
            polygon: [
              [380, 10],
              [450, 10],
              [420, 60],
            ],
          },
        },
        canvas,
      ),
    ).toEqual({
      shape: {
        polygon: [
          [330, 10],
          [400, 10],
          [370, 60],
        ],
      },
    });
  });

  it("xoay 0 thì bỏ trường rotation (giống dữ liệu chưa xoay)", () => {
    const p = clampPlacement(
      { shape: "rect", x: 0, y: 0, width: 10, height: 10, rotation: 360 },
      canvas,
    );
    expect(p).toEqual({ shape: "rect", x: 0, y: 0, width: 20, height: 20 });
  });

  it("đổi hình: chữ nhật xoay 90° thành polygon 4 đỉnh đã xoay; polygon về chữ nhật lấy khung bao", () => {
    const rect: Placement = { shape: "rect", x: 100, y: 100, width: 100, height: 40, rotation: 90 };
    const poly = convertShape(rect, "polygon", canvas);
    expect(Strict.safeParse(poly).success).toBe(true);
    if ("x" in poly) throw new Error("phải là polygon");
    expect(poly.shape.polygon).toHaveLength(4);
    expect(placementBox(poly)).toEqual({ x: 130, y: 70, width: 40, height: 100 });
    expect(convertShape(poly, "rect", canvas)).toEqual({
      shape: "rect",
      x: 130,
      y: 70,
      width: 40,
      height: 100,
    });
    const ellipse = convertShape({ ...rect, shape: "ellipse" }, "polygon", canvas);
    expect("x" in ellipse ? 0 : ellipse.shape.polygon.length).toBe(12);
    expect(convertShape(rect, "ellipse", canvas)).toEqual({ ...rect, shape: "ellipse" });
  });

  it("thêm đỉnh vào giữa cạnh dài nhất, bớt đỉnh giữ tối thiểu 3", () => {
    const tri: Placement = {
      shape: {
        polygon: [
          [0, 0],
          [100, 0],
          [0, 10],
        ],
      },
    };
    const four = addVertex(tri);
    expect("x" in four ? [] : four.shape.polygon).toEqual([
      [0, 0],
      [100, 0],
      [50, 5],
      [0, 10],
    ]);
    expect(removeVertex(four)).toEqual({
      shape: {
        polygon: [
          [0, 0],
          [100, 0],
          [50, 5],
        ],
      },
    });
    expect(removeVertex(tri)).toBe(tri);
  });

  it("ô số: đổi cỡ polygon co giãn các đỉnh theo khung", () => {
    const tri: Placement = {
      shape: {
        polygon: [
          [10, 10],
          [30, 10],
          [10, 50],
        ],
      },
    };
    expect(setBox(tri, { x: 0, width: 40 })).toEqual({
      shape: {
        polygon: [
          [0, 10],
          [40, 10],
          [0, 50],
        ],
      },
    });
  });

  it("ghi theo id, kẹp vào canvas; đổi cỡ canvas kéo mọi hình vào trong", () => {
    let state = autoPlace(fresh());
    const first = state.draft[0]?.khus[0];
    const width = state.frame.canvas?.width;
    if (!first || width === undefined) throw new Error("thiếu dữ liệu");
    state = setPlacement(state, khuId(first), {
      shape: "ellipse",
      x: 99_999,
      y: 0,
      width: 100,
      height: 60,
    });
    expect(getPlacement(state, khuId(first))).toEqual({
      shape: "ellipse",
      x: width - 100,
      y: 0,
      width: 100,
      height: 60,
    });
    const small = resizeCanvas(state, { width: 300, height: 200 });
    expect(small.frame.canvas).toEqual({ width: 300, height: 200 });
    for (const p of allPlacements(small))
      expect(insideCanvas(p, { width: 300, height: 200 })).toBe(true);
    // Vẫn lưu được (khóa ghế ổn định, chỉ đổi vị trí).
    expect(buildGeometry(layoutOf(small)).placed).toBe(true);
  });

  it("bỏ rồi thêm lại sân khấu", () => {
    const state = autoPlace(fresh());
    const without = toggleStage(state);
    expect(without.frame.stage).toBeUndefined();
    expect(layoutOf(without).stage).toBeUndefined();
    const again = toggleStage(without);
    expect(again.frame.stage).toMatchObject({ shape: "rect" });
  });
});

describe("hình mẫu, xoay, lật", () => {
  const canvas = { width: 1000, height: 800 };
  const box: Placement = { shape: "rect", x: 100, y: 100, width: 400, height: 200 };

  it("mọi hình mẫu là polygon hợp lệ (≤ 50 đỉnh), nằm đúng trong khung đang có", () => {
    for (const preset of PRESETS) {
      const shaped = applyPreset(box, preset.id, canvas);
      expect(insideCanvas(shaped, canvas)).toBe(true);
      if ("x" in shaped) throw new Error(preset.id);
      expect(shaped.shape.polygon.length).toBeGreaterThanOrEqual(3);
      expect(shaped.shape.polygon.length).toBeLessThanOrEqual(50);
      const b = placementBox(shaped);
      expect(b.x).toBeGreaterThanOrEqual(100 - 0.1);
      expect(b.y).toBeGreaterThanOrEqual(100 - 0.1);
      expect(b.x + b.width).toBeLessThanOrEqual(500 + 0.1);
      expect(b.y + b.height).toBeLessThanOrEqual(300 + 0.1);
    }
  });

  it("khung đang xoay thì hình mẫu xoay theo", () => {
    const rotated = applyPreset({ ...box, rotation: 90 }, "diamond", canvas);
    // Thoi 400×200 xoay 90° quanh tâm (300, 200) thành 200×400.
    expect(placementBox(rotated)).toEqual({ x: 200, y: 0, width: 200, height: 400 });
  });

  it("Khu hình mẫu vẫn xếp đủ ghế, khóa ghế giữ nguyên", () => {
    for (const id of ["arc-band", "u-shape", "circle", "catwalk"] as const) {
      let state = autoPlace(fresh());
      const first = state.draft[0]?.khus[0];
      const current = first?.position;
      if (!first || !current || !state.frame.canvas) throw new Error("thiếu dữ liệu");
      state = setPlacement(state, khuId(first), applyPreset(current, id, state.frame.canvas));
      const geometry = buildGeometry(layoutOf(state));
      expect(geometry.placed).toBe(true);
      expect(geometry.seats.map((s) => s.key)).toEqual(
        buildGeometry(LAYOUT).seats.map((s) => s.key),
      );
      expect(geometry.seats.every((s) => Number.isFinite(s.x) && Number.isFinite(s.y))).toBe(true);
    }
  });

  it("xoay 90° và lật giữ tâm khung; lật hai lần như cũ", () => {
    const l = applyPreset(box, "l-shape", canvas);
    const turned = rotatePolygon(l, 90);
    expect(placementBox(turned)).toEqual({ x: 200, y: 0, width: 200, height: 400 });
    const flipped = flipPolygon(l, "horizontal");
    expect(placementBox(flipped)).toEqual(placementBox(l));
    expect(flipped).not.toEqual(l);
    expect(flipPolygon(flipped, "horizontal")).toEqual(l);
    expect(flipPolygon(flipPolygon(l, "vertical"), "vertical")).toEqual(l);
  });
});

describe("xoay, lật mọi hình", () => {
  const rect: Placement = { shape: "rect", x: 10, y: 20, width: 100, height: 40 };

  it("chữ nhật, elip: xoay cộng dồn góc, về 0 thì bỏ trường rotation", () => {
    const once = rotatePlacement(rect, 90);
    expect(once).toEqual({ ...rect, rotation: 90 });
    expect(rotatePlacement(rotatePlacement(once, 90), 90)).toEqual({ ...rect, rotation: -90 });
    expect(rotatePlacement(once, -90)).toEqual(rect);
  });

  it("chữ nhật, elip: lật là đảo dấu góc (ảnh gương của khung xoay)", () => {
    const tilted: Placement = { ...rect, shape: "ellipse", rotation: 30 };
    expect(flipPlacement(tilted, "horizontal")).toEqual({ ...tilted, rotation: -30 });
    expect(flipPlacement(tilted, "vertical")).toEqual({ ...tilted, rotation: -30 });
    expect(flipPlacement(rect, "horizontal")).toEqual(rect);
  });

  it("polygon: xoay, lật các đỉnh", () => {
    const horseshoe = applyPreset(rect, "horseshoe", { width: 1000, height: 1000 });
    expect(rotatePlacement(horseshoe, 90)).toEqual(rotatePolygon(horseshoe, 90));
    expect(flipPlacement(horseshoe, "vertical")).toEqual(flipPolygon(horseshoe, "vertical"));
  });
});
