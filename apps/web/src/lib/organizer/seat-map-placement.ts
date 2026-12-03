import type { BoxPlacement, Placement, SeatMapCanvasSize } from "@/lib/seatmap/layout";
import { rotate } from "@/lib/seatmap/shapes";
import { parseIntegerInput } from "./forms";
import type { Draft, DraftFrame, DraftGaArea, DraftKhu } from "./seat-map-editor";

// Đặt vị trí, hình dạng cho sân khấu, Khu, khu đứng trên sơ đồ (issue #106 phần 2: trình kéo thả).
// Mọi hàm ở đây là hàm thuần trên bản nháp; trình kéo thả (Konva) và ô nhập số đều gọi qua đây nên
// cùng một quy tắc của server (services/event/.../seat-map.layout.ts, PR #113):
//   - tọa độ 0–10.000, kích thước > 0 và ≤ 10.000, góc xoay -360–360;
//   - khung chữ nhật/elip nằm trọn trong canvas TRƯỚC khi xoay; mọi đỉnh polygon nằm trong canvas;
//   - polygon 3–50 đỉnh, không kèm x/y/rotation (server parse `.strict()`).
// Đơn vị là đơn vị canvas. Khu tự đặt có kích thước theo số ghế để mật độ ghế các Khu gần bằng nhau.

export const CANVAS_MAX = 10_000;
export const POLYGON_MIN = 3;
export const POLYGON_MAX = 50;
/** Cạnh nhỏ nhất khi kéo co một hình, để hình không biến mất. */
export const MIN_SIZE = 20;
const SEAT_UNIT = 10;
const ROW_UNIT = 12;
const PAD = 16;
const GAP = 40;
const MARGIN = 40;
const MIN_CANVAS = 800;
const STAGE_SIZE = { width: 360, height: 90 };
const GA_SIZE = { width: 260, height: 130 };
/** Số đỉnh khi đổi elip sang polygon. */
const ELLIPSE_POINTS = 12;

export type ShapeKind = "rect" | "ellipse" | "polygon";

/** Phần trên sơ đồ có thể đặt vị trí: sân khấu, một Khu (theo key) hoặc một khu đứng (theo hạng). */
export type PlacementId = "stage" | `khu:${string}` | `ga:${string}`;

export interface PlacementState {
  draft: Draft;
  gaAreas: DraftGaArea[];
  frame: DraftFrame;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const khuId = (khu: DraftKhu): PlacementId => `khu:${khu.key}`;
export const gaId = (area: DraftGaArea): PlacementId => `ga:${area.ticketClassId}`;

export function shapeKind(placement: Placement): ShapeKind {
  return "x" in placement ? placement.shape : "polygon";
}

/** Khung bao chưa xoay (chữ nhật/elip) hoặc khung bao các đỉnh (polygon). */
export function placementBox(placement: Placement): Box {
  if ("x" in placement) {
    const { x, y, width, height } = placement;
    return { x, y, width, height };
  }
  const xs = placement.shape.polygon.map(([x]) => x);
  const ys = placement.shape.polygon.map(([, y]) => y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

const round = (value: number) => Math.round(value * 10) / 10;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Góc về khoảng (-180, 180] cho dễ đọc; server nhận -360–360. */
export function normalizeRotation(degrees: number): number {
  if (!Number.isFinite(degrees)) return 0;
  let r = degrees % 360;
  if (r > 180) r -= 360;
  if (r <= -180) r += 360;
  return round(r);
}

/** Kéo vị trí vào trong canvas: khung (trước xoay) không vượt canvas, polygon dời rồi kẹp từng đỉnh. */
export function clampPlacement(placement: Placement, canvas: SeatMapCanvasSize): Placement {
  if ("x" in placement) {
    const width = clamp(round(placement.width), Math.min(MIN_SIZE, canvas.width), canvas.width);
    const height = clamp(round(placement.height), Math.min(MIN_SIZE, canvas.height), canvas.height);
    const rotation = normalizeRotation(placement.rotation ?? 0);
    return {
      shape: placement.shape,
      x: clamp(round(placement.x), 0, round(canvas.width - width)),
      y: clamp(round(placement.y), 0, round(canvas.height - height)),
      width,
      height,
      ...(rotation !== 0 ? { rotation } : {}),
    };
  }
  const box = placementBox(placement);
  const dx = box.x < 0 ? -box.x : Math.min(0, canvas.width - (box.x + box.width));
  const dy = box.y < 0 ? -box.y : Math.min(0, canvas.height - (box.y + box.height));
  return {
    shape: {
      polygon: placement.shape.polygon.map(([x, y]) => [
        clamp(round(x + dx), 0, canvas.width),
        clamp(round(y + dy), 0, canvas.height),
      ]),
    },
  };
}

export function movePlacement(placement: Placement, dx: number, dy: number): Placement {
  if ("x" in placement) return { ...placement, x: placement.x + dx, y: placement.y + dy };
  return { shape: { polygon: placement.shape.polygon.map(([x, y]) => [x + dx, y + dy]) } };
}

/** Sửa khung/góc của chữ nhật, elip (ô nhập số, tay nắm đổi cỡ). Polygon thì dời và co giãn đỉnh. */
export function setBox(
  placement: Placement,
  changes: Partial<Box> & { rotation?: number },
): Placement {
  if ("x" in placement) {
    const { rotation, ...box } = changes;
    return {
      ...placement,
      ...box,
      ...(rotation !== undefined ? { rotation } : {}),
    };
  }
  const from = placementBox(placement);
  const to = { ...from, ...changes };
  const sx = from.width > 0 ? to.width / from.width : 1;
  const sy = from.height > 0 ? to.height / from.height : 1;
  return {
    shape: {
      polygon: placement.shape.polygon.map(([x, y]) => [
        to.x + (x - from.x) * sx,
        to.y + (y - from.y) * sy,
      ]),
    },
  };
}

/** Đổi kiểu hình, giữ chỗ đang đứng. Khung → polygon lấy các góc (hoặc điểm trên elip) đã xoay. */
export function convertShape(
  placement: Placement,
  kind: ShapeKind,
  canvas: SeatMapCanvasSize,
): Placement {
  if (shapeKind(placement) === kind) return placement;
  if (kind !== "polygon") {
    const box = "x" in placement ? placement : placementBox(placement);
    const rotation = "x" in placement ? (placement.rotation ?? 0) : 0;
    return clampPlacement(
      {
        shape: kind,
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
        ...(rotation ? { rotation } : {}),
      },
      canvas,
    );
  }
  if (!("x" in placement)) return placement;
  const cx = placement.x + placement.width / 2;
  const cy = placement.y + placement.height / 2;
  const hw = placement.width / 2;
  const hh = placement.height / 2;
  const local: [number, number][] =
    placement.shape === "rect"
      ? [
          [-hw, -hh],
          [hw, -hh],
          [hw, hh],
          [-hw, hh],
        ]
      : Array.from({ length: ELLIPSE_POINTS }, (_, i) => {
          const a = (i / ELLIPSE_POINTS) * Math.PI * 2;
          return [hw * Math.cos(a), hh * Math.sin(a)];
        });
  const points = local.map(([x, y]) => {
    const [rx, ry] = rotate(x, y, placement.rotation ?? 0);
    return [cx + rx, cy + ry] as [number, number];
  });
  return clampPlacement({ shape: { polygon: points } }, canvas);
}

/** Thêm một đỉnh vào giữa cạnh dài nhất (tối đa 50 đỉnh). */
export function addVertex(placement: Placement): Placement {
  if ("x" in placement) return placement;
  const points = placement.shape.polygon;
  if (points.length >= POLYGON_MAX) return placement;
  let best = 0;
  let longest = -1;
  points.forEach(([x, y], i) => {
    const [nx, ny] = points[(i + 1) % points.length] ?? [x, y];
    const length = Math.hypot(nx - x, ny - y);
    if (length > longest) {
      longest = length;
      best = i;
    }
  });
  const [ax, ay] = points[best] ?? [0, 0];
  const [bx, by] = points[(best + 1) % points.length] ?? [ax, ay];
  const next = [...points];
  next.splice(best + 1, 0, [round((ax + bx) / 2), round((ay + by) / 2)]);
  return { shape: { polygon: next } };
}

/** Bớt một đỉnh (mặc định đỉnh cuối), giữ tối thiểu 3 đỉnh. */
export function removeVertex(placement: Placement, index?: number): Placement {
  if ("x" in placement) return placement;
  const points = placement.shape.polygon;
  if (points.length <= POLYGON_MIN) return placement;
  const at = index ?? points.length - 1;
  return { shape: { polygon: points.filter((_, i) => i !== at) } };
}

export function moveVertex(
  placement: Placement,
  index: number,
  x: number,
  y: number,
  canvas: SeatMapCanvasSize,
): Placement {
  if ("x" in placement) return placement;
  return {
    shape: {
      polygon: placement.shape.polygon.map((point, i) =>
        i === index ? [clamp(round(x), 0, canvas.width), clamp(round(y), 0, canvas.height)] : point,
      ),
    },
  };
}

/** Xoay các đỉnh polygon quanh tâm khung bao (polygon không có trường `rotation`). */
export function rotatePolygon(placement: Placement, degrees: number): Placement {
  if ("x" in placement) return placement;
  const box = placementBox(placement);
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  return {
    shape: {
      polygon: placement.shape.polygon.map(([x, y]) => {
        const [rx, ry] = rotate(x - cx, y - cy, degrees);
        return [round(cx + rx), round(cy + ry)];
      }),
    },
  };
}

/** Lật polygon ngang (trái ↔ phải) hoặc dọc (trên ↔ dưới) trong khung bao. */
export function flipPolygon(placement: Placement, axis: "horizontal" | "vertical"): Placement {
  if ("x" in placement) return placement;
  const box = placementBox(placement);
  return {
    shape: {
      polygon: placement.shape.polygon.map(([x, y]) =>
        axis === "horizontal"
          ? [round(box.x + box.x + box.width - x), y]
          : [x, round(box.y + box.y + box.height - y)],
      ),
    },
  };
}

/** Khung với góc mới; góc 0 thì bỏ trường `rotation`. */
function withRotation(box: BoxPlacement, degrees: number): Placement {
  const rotation = normalizeRotation(degrees);
  const { shape, x, y, width, height } = box;
  return rotation === 0 ? { shape, x, y, width, height } : { shape, x, y, width, height, rotation };
}

/** Xoay mọi hình: khung tăng `rotation`, polygon xoay các đỉnh. */
export function rotatePlacement(placement: Placement, degrees: number): Placement {
  if ("x" in placement) {
    return withRotation(placement, (placement.rotation ?? 0) + degrees);
  }
  return rotatePolygon(placement, degrees);
}

/**
 * Lật mọi hình. Chữ nhật/elip đối xứng nên lật = đảo dấu góc xoay (ảnh gương của khung xoay θ là
 * khung xoay -θ); polygon lật các đỉnh.
 */
export function flipPlacement(placement: Placement, axis: "horizontal" | "vertical"): Placement {
  if ("x" in placement) {
    return withRotation(placement, -(placement.rotation ?? 0));
  }
  return flipPolygon(placement, axis);
}

// ---------- Hình mẫu ----------
// Dựng sẵn bằng polygon (≤ 50 đỉnh) nên server nhận như mọi polygon khác. Tọa độ trong ô đơn vị
// [0, 1]², rồi co giãn theo khung của phần đang chọn (giữ góc xoay nếu có).

export type PresetId =
  | "circle"
  | "rounded"
  | "triangle"
  | "diamond"
  | "hexagon"
  | "octagon"
  | "half-circle"
  | "arc-band"
  | "l-shape"
  | "t-shape"
  | "u-shape"
  | "catwalk"
  | "horseshoe"
  | "c-ring"
  | "stadium"
  | "sector"
  | "trapezoid"
  | "parallelogram"
  | "chamfer"
  | "pentagon"
  | "cross"
  | "thrust";

export const PRESETS: { id: PresetId; label: string }[] = [
  { id: "circle", label: "Tròn" },
  { id: "rounded", label: "Bo góc" },
  { id: "triangle", label: "Tam giác" },
  { id: "diamond", label: "Thoi" },
  { id: "hexagon", label: "Lục giác" },
  { id: "octagon", label: "Bát giác" },
  { id: "half-circle", label: "Nửa tròn" },
  { id: "arc-band", label: "Dải cung" },
  { id: "l-shape", label: "Chữ L" },
  { id: "t-shape", label: "Chữ T" },
  { id: "u-shape", label: "Chữ U" },
  { id: "catwalk", label: "Sân khấu catwalk" },
  { id: "horseshoe", label: "Móng ngựa" },
  { id: "c-ring", label: "Vành khuyết" },
  { id: "stadium", label: "Bầu dục dài" },
  { id: "sector", label: "Hình quạt" },
  { id: "trapezoid", label: "Hình thang" },
  { id: "parallelogram", label: "Bình hành" },
  { id: "chamfer", label: "Vát góc" },
  { id: "pentagon", label: "Ngũ giác" },
  { id: "cross", label: "Chữ thập" },
  { id: "thrust", label: "Sân khấu nhô" },
];

/** Đỉnh của hình mẫu trong ô đơn vị [0, 1]² (để vẽ hình minh họa trên nút). */
export function presetPoints(id: PresetId): [number, number][] {
  return PRESET_POINTS[id]();
}

/** Điểm trên elip nội tiếp ô đơn vị, góc đo từ trục x theo chiều kim đồng hồ (y xuống). */
function onUnitEllipse(count: number, start = 0): [number, number][] {
  return Array.from({ length: count }, (_, i) => {
    const a = start + (i / count) * Math.PI * 2;
    return [0.5 + 0.5 * Math.cos(a), 0.5 + 0.5 * Math.sin(a)];
  });
}

/** Cung từ góc `from` tới `to` (radian), tâm (0.5, 0), bán kính ngang 0.5·r, dọc r. */
function unitArc(from: number, to: number, r: number, count: number): [number, number][] {
  return Array.from({ length: count }, (_, i) => {
    const a = from + ((to - from) * i) / (count - 1);
    return [0.5 + 0.5 * r * Math.cos(a), r * Math.sin(a)];
  });
}

/** Cung elip tâm (cx, cy), bán kính (rx, ry), góc từ `from` tới `to` (radian, y xuống). */
function ellipseArc(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  from: number,
  to: number,
  count: number,
): [number, number][] {
  return Array.from({ length: count }, (_, i) => {
    const a = from + ((to - from) * i) / (count - 1);
    return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)];
  });
}

function roundedUnit(radius: number, perCorner: number): [number, number][] {
  const corners: [number, number, number][] = [
    [1 - radius, radius, -Math.PI / 2],
    [1 - radius, 1 - radius, 0],
    [radius, 1 - radius, Math.PI / 2],
    [radius, radius, Math.PI],
  ];
  return corners.flatMap(([cx, cy, start]) =>
    Array.from({ length: perCorner }, (_, i) => {
      const a = start + ((Math.PI / 2) * i) / (perCorner - 1);
      return [cx + radius * Math.cos(a), cy + radius * Math.sin(a)] as [number, number];
    }),
  );
}

const PRESET_POINTS: Record<PresetId, () => [number, number][]> = {
  circle: () => onUnitEllipse(32, -Math.PI / 2),
  rounded: () => roundedUnit(0.18, 6),
  triangle: () => [
    [0.5, 0],
    [1, 1],
    [0, 1],
  ],
  diamond: () => [
    [0.5, 0],
    [1, 0.5],
    [0.5, 1],
    [0, 0.5],
  ],
  hexagon: () => onUnitEllipse(6),
  octagon: () => onUnitEllipse(8, Math.PI / 8),
  // Mặt phẳng ở trên (hướng sân khấu), cong ra phía khán đài.
  "half-circle": () => unitArc(0, Math.PI, 1, 24),
  "arc-band": () => [...unitArc(0, Math.PI, 1, 20), ...unitArc(Math.PI, 0, 0.45, 14)],
  "l-shape": () => [
    [0, 0],
    [0.4, 0],
    [0.4, 0.6],
    [1, 0.6],
    [1, 1],
    [0, 1],
  ],
  "t-shape": () => [
    [0, 0],
    [1, 0],
    [1, 0.4],
    [0.65, 0.4],
    [0.65, 1],
    [0.35, 1],
    [0.35, 0.4],
    [0, 0.4],
  ],
  "u-shape": () => [
    [0, 0],
    [0.3, 0],
    [0.3, 0.6],
    [0.7, 0.6],
    [0.7, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ],
  // Móng ngựa mở về phía trên (phía sân khấu): hai cánh thẳng, đáy cong, khoét lòng ở giữa.
  horseshoe: () => [
    [0, 0],
    ...ellipseArc(0.5, 0.5, 0.5, 0.5, Math.PI, 0, 17),
    [1, 0],
    [0.74, 0],
    ...ellipseArc(0.5, 0.5, 0.24, 0.26, 0, Math.PI, 13),
    [0.26, 0],
  ],
  // Vành tròn 270° bao quanh sân khấu giữa sân, chừa khoảng trống phía trên.
  "c-ring": () => [
    ...ellipseArc(0.5, 0.5, 0.5, 0.5, -Math.PI / 4, (Math.PI * 5) / 4, 22),
    ...ellipseArc(0.5, 0.5, 0.28, 0.28, (Math.PI * 5) / 4, -Math.PI / 4, 16),
  ],
  // Hai đầu bán nguyệt nối bằng hai cạnh thẳng (đường chạy sân vận động).
  stadium: () => [
    ...ellipseArc(0.75, 0.5, 0.25, 0.5, -Math.PI / 2, Math.PI / 2, 14),
    ...ellipseArc(0.25, 0.5, 0.25, 0.5, Math.PI / 2, (Math.PI * 3) / 2, 14),
  ],
  // Quạt 90° mở rộng xuống dưới, đỉnh ở giữa cạnh trên.
  sector: () => [[0.5, 0], ...ellipseArc(0.5, 0, 0.7, 1, Math.PI / 4, (Math.PI * 3) / 4, 16)],
  // Khán đài hẹp phía sân khấu, rộng dần ra sau.
  trapezoid: () => [
    [0.2, 0],
    [0.8, 0],
    [1, 1],
    [0, 1],
  ],
  parallelogram: () => [
    [0.25, 0],
    [1, 0],
    [0.75, 1],
    [0, 1],
  ],
  chamfer: () => [
    [0.15, 0],
    [0.85, 0],
    [1, 0.2],
    [1, 0.8],
    [0.85, 1],
    [0.15, 1],
    [0, 0.8],
    [0, 0.2],
  ],
  pentagon: () => [
    [0.5, 0],
    [1, 0.38],
    [0.81, 1],
    [0.19, 1],
    [0, 0.38],
  ],
  cross: () => [
    [0.35, 0],
    [0.65, 0],
    [0.65, 0.35],
    [1, 0.35],
    [1, 0.65],
    [0.65, 0.65],
    [0.65, 1],
    [0.35, 1],
    [0.35, 0.65],
    [0, 0.65],
    [0, 0.35],
    [0.35, 0.35],
  ],
  // Sân khấu nhô: phần chính phía trên, phần nhô ra khán đài bo tròn ở cuối.
  thrust: () => [
    [0, 0],
    [1, 0],
    [1, 0.45],
    [0.7, 0.45],
    ...ellipseArc(0.5, 0.75, 0.2, 0.25, 0, Math.PI, 11),
    [0.3, 0.45],
    [0, 0.45],
  ],
  // Sân khấu chính phía trên, lối đi hẹp chạy xuống khán đài, bục nhỏ ở cuối.
  catwalk: () => [
    [0, 0],
    [1, 0],
    [1, 0.35],
    [0.55, 0.35],
    [0.55, 0.82],
    [0.62, 0.82],
    [0.62, 1],
    [0.38, 1],
    [0.38, 0.82],
    [0.45, 0.82],
    [0.45, 0.35],
    [0, 0.35],
  ],
};

/** Thay hình của phần đang chọn bằng hình mẫu, vừa khung (trước xoay) và giữ góc xoay hiện có. */
export function applyPreset(
  placement: Placement,
  preset: PresetId,
  canvas: SeatMapCanvasSize,
): Placement {
  const box = placementBox(placement);
  const rotation = "x" in placement ? (placement.rotation ?? 0) : 0;
  const shaped: Placement = {
    shape: {
      polygon: PRESET_POINTS[preset]().map(([u, v]) => [
        box.x + u * box.width,
        box.y + v * box.height,
      ]),
    },
  };
  return clampPlacement(rotation ? rotatePolygon(shaped, rotation) : shaped, canvas);
}

// ---------- Đọc/ghi vị trí theo id ----------

export function getPlacement(state: PlacementState, id: PlacementId): Placement | undefined {
  if (id === "stage") return state.frame.stage;
  if (id.startsWith("khu:")) {
    const key = id.slice(4);
    for (const block of state.draft) {
      const khu = block.khus.find((k) => k.key === key);
      if (khu) return khu.position;
    }
    return undefined;
  }
  const classId = id.slice(3);
  return state.gaAreas.find((a) => a.ticketClassId === classId)?.position;
}

/** Ghi vị trí (đã kẹp vào canvas). Không có canvas thì không ghi được. */
export function setPlacement(
  state: PlacementState,
  id: PlacementId,
  placement: Placement,
): PlacementState {
  const canvas = state.frame.canvas;
  if (!canvas) return state;
  const next = clampPlacement(placement, canvas);
  if (id === "stage") return { ...state, frame: { ...state.frame, stage: next } };
  if (id.startsWith("khu:")) {
    const key = id.slice(4);
    return {
      ...state,
      draft: state.draft.map((block) =>
        block.khus.some((k) => k.key === key)
          ? {
              ...block,
              khus: block.khus.map((k) => (k.key === key ? { ...k, position: next } : k)),
            }
          : block,
      ),
    };
  }
  const classId = id.slice(3);
  return {
    ...state,
    gaAreas: state.gaAreas.map((a) => (a.ticketClassId === classId ? { ...a, position: next } : a)),
  };
}

/** Đổi cỡ canvas (1–10.000) rồi kéo mọi vị trí vào trong khung mới. */
export function resizeCanvas(state: PlacementState, size: SeatMapCanvasSize): PlacementState {
  const canvas = {
    width: clamp(Math.round(size.width), 1, CANVAS_MAX),
    height: clamp(Math.round(size.height), 1, CANVAS_MAX),
  };
  const fit = (p: Placement | undefined) => (p ? clampPlacement(p, canvas) : undefined);
  const stage = fit(state.frame.stage);
  return {
    frame: { canvas, ...(stage ? { stage } : {}) },
    draft: state.draft.map((block) => ({
      ...block,
      khus: block.khus.map((k) => (k.position ? { ...k, position: fit(k.position) } : k)),
    })),
    gaAreas: state.gaAreas.map((a) => (a.position ? { ...a, position: fit(a.position) } : a)),
  };
}

/** Thêm sân khấu (chữ nhật giữa cạnh trên) hoặc bỏ sân khấu. */
export function toggleStage(state: PlacementState): PlacementState {
  const canvas = state.frame.canvas;
  if (!canvas) return state;
  if (state.frame.stage) return { ...state, frame: { canvas } };
  const width = Math.min(STAGE_SIZE.width, canvas.width);
  const height = Math.min(STAGE_SIZE.height, canvas.height);
  const stage = clampPlacement(
    {
      shape: "rect",
      x: (canvas.width - width) / 2,
      y: Math.min(MARGIN, canvas.height - height),
      width,
      height,
    },
    canvas,
  );
  return { ...state, frame: { canvas, stage } };
}

// ---------- Tự đặt vị trí ----------

function khuSize(khu: DraftKhu): { width: number; height: number } {
  const seats = khu.rows.map((r) => parseIntegerInput(r.seats) ?? 0);
  const widest = Math.max(1, ...seats);
  return {
    width: Math.max(80, widest * SEAT_UNIT + PAD * 2),
    height: Math.max(60, Math.max(1, khu.rows.length) * ROW_UNIT + PAD * 2),
  };
}

interface Pending {
  id: PlacementId;
  shape: "rect" | "ellipse";
  width: number;
  height: number;
}

/**
 * Đặt vị trí cho mọi phần chưa có vị trí; phần đã có giữ nguyên.
 * - Sơ đồ chưa có vị trí nào: tạo canvas, sân khấu giữa cạnh trên, khu đứng một hàng ngay dưới sân
 *   khấu, rồi mỗi Block một hàng Khu từ trái sang phải (Block đầu gần sân khấu nhất), giống thứ tự
 *   của sơ đồ tự xếp vòng cung.
 * - Đã có vị trí: phần mới xếp thành hàng bên dưới phần đã có; canvas cao thêm nếu cần.
 * Quá 10.000 thì thu nhỏ đều các phần mới để vừa canvas.
 */
export function autoPlace(state: PlacementState): PlacementState {
  const placedItems = [
    state.frame.stage,
    ...state.draft.flatMap((b) => b.khus.map((k) => k.position)),
    ...state.gaAreas.map((a) => a.position),
  ].filter((p): p is Placement => p !== undefined);
  const fresh = placedItems.length === 0;

  const rows: Pending[][] = [];
  const gaRow = state.gaAreas
    .filter((a) => !a.position)
    .map((a): Pending => ({ id: gaId(a), shape: "ellipse", ...GA_SIZE }));
  if (gaRow.length > 0) rows.push(gaRow);
  for (const block of state.draft) {
    const row = block.khus
      .filter((k) => !k.position)
      .map((k): Pending => ({ id: khuId(k), shape: "rect", ...khuSize(k) }));
    if (row.length > 0) rows.push(row);
  }
  if (rows.length === 0 && state.frame.canvas) return state;

  const existingWidth = state.frame.canvas?.width ?? 0;
  const contentBottom = placedItems.reduce((bottom, p) => {
    const box = placementBox(p);
    return Math.max(bottom, box.y + box.height);
  }, 0);
  // Phần mới bắt đầu từ dưới phần đã có (sơ đồ mới: chừa chỗ cho sân khấu).
  const top = fresh ? MARGIN + STAGE_SIZE.height + GAP : contentBottom + GAP;
  const widthLimit = (fresh ? CANVAS_MAX : Math.max(existingWidth, MIN_CANVAS)) - MARGIN * 2;

  // Xếp hàng, xuống dòng khi tràn bề ngang.
  const lines: { items: Pending[]; width: number; height: number }[] = [];
  for (const row of rows) {
    let line: { items: Pending[]; width: number; height: number } = {
      items: [],
      width: 0,
      height: 0,
    };
    for (const item of row) {
      const w = Math.min(item.width, widthLimit);
      const add = (line.items.length > 0 ? GAP : 0) + w;
      if (line.items.length > 0 && line.width + add > widthLimit) {
        lines.push(line);
        line = { items: [], width: 0, height: 0 };
      }
      line.width += (line.items.length > 0 ? GAP : 0) + w;
      line.height = Math.max(line.height, item.height);
      line.items.push({ ...item, width: w });
    }
    if (line.items.length > 0) lines.push(line);
  }

  const contentWidth = Math.max(0, ...lines.map((l) => l.width));
  const contentHeight = lines.reduce((h, l, i) => h + l.height + (i > 0 ? GAP : 0), 0);
  const width = Math.max(existingWidth, MIN_CANVAS, contentWidth + MARGIN * 2);
  // Quá giới hạn chiều cao: thu nhỏ đều phần mới.
  const room = CANVAS_MAX - MARGIN - top;
  const factor = contentHeight > room && room > 0 ? room / contentHeight : 1;
  const height = Math.min(
    CANVAS_MAX,
    Math.max(
      state.frame.canvas?.height ?? 0,
      fresh ? 600 : 0,
      top + contentHeight * factor + MARGIN,
    ),
  );
  const canvas = { width: Math.min(CANVAS_MAX, Math.round(width)), height: Math.round(height) };

  let next: PlacementState = { ...state, frame: { ...state.frame, canvas } };
  let y = top;
  for (const line of lines) {
    let x = (canvas.width - line.width * factor) / 2;
    for (const item of line.items) {
      const w = item.width * factor;
      const h = item.height * factor;
      next = setPlacement(next, item.id, {
        shape: item.shape,
        x,
        y: y + ((line.height - item.height) * factor) / 2,
        width: w,
        height: h,
      });
      x += w + GAP * factor;
    }
    y += (line.height + GAP) * factor;
  }
  if (fresh) next = toggleStage(next);
  return next;
}
