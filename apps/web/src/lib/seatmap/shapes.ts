import type { Placement } from "./layout";

// Hình vẽ trên sơ đồ, trong "điểm thế giới" (trục y hướng xuống, như canvas).
// - `arc`: hình quạt vành khăn tâm (0, 0) của sơ đồ tự xếp; góc tính từ trục thẳng lên, âm lệch
//   trái (quy ước `onArc` trong geometry.ts).
// - `rect`/`ellipse`: khung (x, y) là góc trên-trái TRƯỚC khi xoay; `rotation` là độ, theo chiều
//   kim đồng hồ, quanh tâm khung (đúng quy ước event-service ở PR #113).
// - `polygon`: các đỉnh theo thứ tự, tự khép kín.

export type Shape =
  | { kind: "arc"; innerRadius: number; outerRadius: number; startAngle: number; endAngle: number }
  | {
      kind: "rect" | "ellipse";
      x: number;
      y: number;
      width: number;
      height: number;
      rotation: number;
    }
  | { kind: "polygon"; points: [number, number][] };

/** Hình đến từ vị trí của hợp đồng (không có hình quạt). */
export type PlacedShape = Exclude<Shape, { kind: "arc" }>;

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function emptyBounds(): Bounds {
  return { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
}

export function extend(bounds: Bounds, x: number, y: number, pad = 0): void {
  bounds.minX = Math.min(bounds.minX, x - pad);
  bounds.minY = Math.min(bounds.minY, y - pad);
  bounds.maxX = Math.max(bounds.maxX, x + pad);
  bounds.maxY = Math.max(bounds.maxY, y + pad);
}

/** Vị trí của hợp đồng (đơn vị canvas) → hình trong điểm thế giới, nhân hệ số `scale`. */
export function shapeFromPlacement(placement: Placement, scale: number): PlacedShape {
  if ("x" in placement) {
    return {
      kind: placement.shape,
      x: placement.x * scale,
      y: placement.y * scale,
      width: placement.width * scale,
      height: placement.height * scale,
      rotation: placement.rotation ?? 0,
    };
  }
  return {
    kind: "polygon",
    points: placement.shape.polygon.map(([x, y]) => [x * scale, y * scale]),
  };
}

/** Xoay vector (x, y) theo chiều kim đồng hồ trên màn hình (trục y hướng xuống). */
export function rotate(x: number, y: number, degrees: number): [number, number] {
  const r = (degrees * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  return [x * cos - y * sin, x * sin + y * cos];
}

/** Khung bao của polygon. */
export function polygonBox(points: readonly [number, number][]): Bounds {
  const box = emptyBounds();
  for (const [x, y] of points) extend(box, x, y);
  return box;
}

/** Khung bao của hình (sau khi xoay). Elip xoay lấy theo khung xoay: hơi rộng, đủ cho khung nhìn. */
export function shapeBounds(shape: Shape): Bounds {
  if (shape.kind === "polygon") return polygonBox(shape.points);
  const box = emptyBounds();
  if (shape.kind === "arc") {
    // Lấy mẫu dọc hai cung: đủ chính xác cho khung nhìn, không cần công thức đúng tuyệt đối.
    for (let k = 0; k <= 16; k += 1) {
      const angle = shape.startAngle + ((shape.endAngle - shape.startAngle) * k) / 16;
      for (const radius of [shape.innerRadius, shape.outerRadius]) {
        extend(box, radius * Math.sin(angle), -radius * Math.cos(angle));
      }
    }
    return box;
  }
  const cx = shape.x + shape.width / 2;
  const cy = shape.y + shape.height / 2;
  for (const [sx, sy] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ] as const) {
    const [dx, dy] = rotate((sx * shape.width) / 2, (sy * shape.height) / 2, shape.rotation);
    extend(box, cx + dx, cy + dy);
  }
  return box;
}

/** Tâm để đặt nhãn: tâm khung (rect/ellipse), tâm khung bao (polygon). */
export function shapeCenter(shape: PlacedShape): { x: number; y: number } {
  if (shape.kind === "polygon") {
    const box = polygonBox(shape.points);
    return { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 };
  }
  return { x: shape.x + shape.width / 2, y: shape.y + shape.height / 2 };
}

/**
 * Các đoạn mà đường thẳng `origin + s·dir` (dir là vector đơn vị) cắt bên trong polygon, trả về
 * theo `s` tăng dần. Quy tắc chẵn-lẻ nên polygon lõm (chữ U) cho nhiều đoạn.
 */
export function lineSegmentsInPolygon(
  points: readonly [number, number][],
  origin: { x: number; y: number },
  dir: { x: number; y: number },
): [number, number][] {
  const hits: number[] = [];
  // Pháp tuyến của đường thẳng: điểm p nằm phía nào thì dấu của dot(p − origin, normal).
  const nx = -dir.y;
  const ny = dir.x;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    if (!a || !b) continue;
    const da = (a[0] - origin.x) * nx + (a[1] - origin.y) * ny;
    const db = (b[0] - origin.x) * nx + (b[1] - origin.y) * ny;
    // Nửa mở [da, db) để đỉnh nằm đúng trên đường thẳng không bị đếm hai lần.
    if (da > 0 === db > 0) continue;
    const t = da / (da - db);
    const px = a[0] + (b[0] - a[0]) * t;
    const py = a[1] + (b[1] - a[1]) * t;
    hits.push((px - origin.x) * dir.x + (py - origin.y) * dir.y);
  }
  hits.sort((p, q) => p - q);
  const segments: [number, number][] = [];
  for (let i = 0; i + 1 < hits.length; i += 2) {
    const from = hits[i];
    const to = hits[i + 1];
    if (from !== undefined && to !== undefined && to > from) segments.push([from, to]);
  }
  return segments;
}
