import type { Placement, SeatMapCanvasSize } from "@/lib/seatmap/layout";
import {
  lineSegmentsInPolygon,
  polygonBox,
  rotate,
  shapeFromPlacement,
  type Bounds,
} from "@/lib/seatmap/shapes";

// Hỗ trợ trình kéo thả (issue #106 phần 2): lưới bắt dính và cảnh báo chồng lấn.
// Server không kiểm chồng lấn (PR #113) nên đây chỉ là cảnh báo, không chặn lưu.

const GRID_STEPS = [5, 10, 20, 50, 100];
/** Số ô tối đa theo cạnh dài, để lưới không quá dày. */
const MAX_CELLS = 100;
const ELLIPSE_POINTS = 48;
/** Lấn nhau dưới mức này (đơn vị canvas) coi như chỉ chạm cạnh. */
const TOLERANCE = 1;
const MAX_SCAN_LINES = 200;

/** Bước lưới theo cỡ canvas. */
export function gridStep(canvas: SeatMapCanvasSize): number {
  const side = Math.max(canvas.width, canvas.height);
  return GRID_STEPS.find((step) => side / step <= MAX_CELLS) ?? 100;
}

/** Làm tròn về vạch lưới gần nhất; `step` null là tắt bắt dính. */
export function snap(value: number, step: number | null): number {
  return step === null ? value : Math.round(value / step) * step;
}

/** Đường viền thật (đã xoay) của một vị trí, dạng polygon. */
function outline(placement: Placement): [number, number][] {
  const shape = shapeFromPlacement(placement, 1);
  if (shape.kind === "polygon") return shape.points;
  const hw = shape.width / 2;
  const hh = shape.height / 2;
  const local: [number, number][] =
    shape.kind === "rect"
      ? [
          [-hw, -hh],
          [hw, -hh],
          [hw, hh],
          [-hw, hh],
        ]
      : Array.from({ length: ELLIPSE_POINTS }, (_, i) => {
          const angle = (i / ELLIPSE_POINTS) * Math.PI * 2;
          return [Math.cos(angle) * hw, Math.sin(angle) * hh];
        });
  return local.map(([x, y]) => {
    const [dx, dy] = rotate(x, y, shape.rotation);
    return [shape.x + hw + dx, shape.y + hh + dy];
  });
}

interface Outlined<T> {
  item: T;
  points: [number, number][];
  box: Bounds;
}

/** Quét các đường ngang qua phần giao của hai khung bao: đúng cả với polygon lõm (chữ U, L). */
function intersects(a: Outlined<unknown>, b: Outlined<unknown>): boolean {
  const top = Math.max(a.box.minY, b.box.minY);
  const height = Math.min(a.box.maxY, b.box.maxY) - top;
  const width = Math.min(a.box.maxX, b.box.maxX) - Math.max(a.box.minX, b.box.minX);
  if (height <= TOLERANCE || width <= TOLERANCE) return false;
  const lines = Math.min(MAX_SCAN_LINES, Math.ceil(height));
  for (let i = 0; i < lines; i += 1) {
    const origin = { x: 0, y: top + ((i + 0.5) * height) / lines };
    const dir = { x: 1, y: 0 };
    const left = lineSegmentsInPolygon(a.points, origin, dir);
    const right = lineSegmentsInPolygon(b.points, origin, dir);
    for (const [from, to] of left) {
      if (right.some(([f, t]) => Math.min(to, t) - Math.max(from, f) > TOLERANCE)) return true;
    }
  }
  return false;
}

/** Các cặp hình chồng lên nhau, theo thứ tự trong danh sách. Chạm cạnh không tính. */
export function findOverlaps<T extends { placement: Placement }>(items: readonly T[]): [T, T][] {
  const shapes = items.map((item): Outlined<T> => {
    const points = outline(item.placement);
    return { item, points, box: polygonBox(points) };
  });
  const pairs: [T, T][] = [];
  shapes.forEach((a, i) => {
    for (const b of shapes.slice(i + 1)) {
      if (intersects(a, b)) pairs.push([a.item, b.item]);
    }
  });
  return pairs;
}
