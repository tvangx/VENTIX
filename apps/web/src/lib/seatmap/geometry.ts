import type { Placement, SeatMapLayout } from "./layout";
import {
  emptyBounds,
  extend,
  lineSegmentsInPolygon,
  polygonBox,
  rotate,
  shapeBounds,
  shapeCenter,
  shapeFromPlacement,
  type Bounds,
  type PlacedShape,
  type Shape,
} from "./shapes";

export type { Bounds, Shape } from "./shapes";

// Dàn layout seat map thành tọa độ vẽ. Đơn vị là "điểm thế giới"; canvas tự co giãn khi hiển thị.
// Tên gọi trên UI: hợp đồng `zones[]` là Block (A, B…), `zones[].blocks[]` là Khu (B1, B2…).
// Trong code giữ tên trường của hợp đồng: `zone` = Block, `block` = Khu.
//
// Có hai chế độ:
//
// 1. Tự xếp (layout không có vị trí, như wireframe V-105 `Seat-D`):
//    - Sân khấu nằm dưới, tâm cung là (0, 0); trục y hướng xuống nên ghế có y âm.
//    - Mỗi Block là một dải cung; Block đầu tiên gần sân khấu nhất.
//    - Các Khu của một Block xếp cạnh nhau trên cung, cách nhau một khoảng trống.
//    - Hàng đầu tiên của Khu gần sân khấu nhất; ghế số 1 ở bên trái nhìn từ khán đài.
//    - Khu đứng (`ga_areas`) là một dải cung liền sát sân khấu, trước mọi Block ghế; nhiều khu
//      đứng thì chia đều dải theo thứ tự trong layout, từ trái sang phải.
//
// 2. Theo vị trí (issue #106, PR #113): layout có `canvas` và MỌI Khu, khu đứng đều có `position`
//    (đúng quy tắc "tất cả hoặc không" của server). Thiếu một trong hai thì quay về chế độ 1.
//    - Tọa độ canvas nhân một hệ số chung để Khu chật nhất có ghế cách nhau đúng SEAT_SPACING
//      (ghế không bao giờ chồng nhau, bán kính ghế giữ nguyên).
//    - Ghế xếp trong khung của Khu (trước khi xoay rồi xoay theo `rotation`): hàng đầu ở cạnh gần
//      tâm sân khấu nhất (không có sân khấu thì coi như sân khấu ở phía trên), ghế số 1 bên trái
//      nhìn từ khán đài. Elip/polygon: mỗi hàng nằm trong dây cung cắt qua hình.
//    - Sân khấu chỉ vẽ khi layout có `stage`.

export const SEAT_SPACING = 12;
export const ROW_SPACING = 14;
export const SEAT_RADIUS = 4.5;
const BLOCK_GAP = 28;
const ZONE_GAP = 40;
export const STAGE_RADIUS = 90;
/** Góc tối đa một Block được trải ra (radian); Block rộng hơn thì bán kính tăng lên. */
const MAX_SPAN = (Math.PI * 160) / 180;
/** Bề sâu dải khu đứng và khoảng trống (theo cung) giữa hai khu đứng cạnh nhau. */
export const GA_DEPTH = 70;
const GA_GAP = 10;
/** Dây cung hẹp hơn tỉ lệ này của bề ngang Khu thì nới ra, để hệ số phóng không vọt lên. */
const MIN_CHORD_RATIO = 0.5;

export interface SeatPoint {
  /** Khóa duy nhất theo vị trí: "block:khu:hàng:số" (tức zone:block của hợp đồng) (chỉ số, bắt đầu từ 0, trừ số ghế). */
  key: string;
  x: number;
  y: number;
  zone: number;
  block: number;
  row: number;
  seatNo: number;
  rowLabel: string;
  ticketClassId: string;
}

export interface BlockGeometry {
  zone: number;
  block: number;
  name: string;
  /** Chỉ số ghế trong `seats` của block này: [start, end). */
  start: number;
  end: number;
  bounds: Bounds;
  /** Viền Khu (chỉ có ở chế độ theo vị trí). */
  outline: Shape | null;
}

export interface ZoneGeometry {
  index: number;
  name: string;
  bounds: Bounds;
  seatCount: number;
}

export interface RowLabel {
  text: string;
  x: number;
  y: number;
}

/** Hình có nhãn ở giữa: khu đứng, sân khấu. */
export interface LabelledShape {
  shape: Shape;
  /** Tâm nhãn. */
  center: { x: number; y: number };
  /** Bề rộng tối đa của nhãn. */
  labelWidth: number;
  fontSize: number;
  bounds: Bounds;
}

export interface GaAreaGeometry extends LabelledShape {
  index: number;
  name: string;
  ticketClassId: string;
}

export interface SeatMapGeometry {
  /** true khi vẽ theo vị trí Organizer đặt; false khi tự xếp vòng cung. */
  placed: boolean;
  seats: SeatPoint[];
  gaAreas: GaAreaGeometry[];
  blocks: BlockGeometry[];
  zones: ZoneGeometry[];
  rowLabels: RowLabel[];
  bounds: Bounds;
  stage: LabelledShape | null;
  /** Điểm thế giới trên một đơn vị canvas (chế độ theo vị trí); tự xếp vòng cung là 1. */
  scale: number;
}

export function seatKey(zone: number, block: number, row: number, seatNo: number): string {
  return `${zone}:${block}:${row}:${seatNo}`;
}

/** Mã ghế cho người dùng đọc. */
export function seatName(seat: Pick<SeatPoint, "rowLabel" | "seatNo">): string {
  // Hàng đặt tên bằng số: "3-7" thay vì "37".
  return `${seat.rowLabel}${/\d$/.test(seat.rowLabel) ? "-" : ""}${seat.seatNo}`;
}

function merge(target: Bounds, other: Bounds): void {
  extend(target, other.minX, other.minY);
  extend(target, other.maxX, other.maxY);
}

export function buildGeometry(layout: SeatMapLayout): SeatMapGeometry {
  return isPlaced(layout) ? buildPlaced(layout) : buildArc(layout);
}

/** Chế độ theo vị trí chỉ dùng khi có canvas và mọi Khu, khu đứng đều đã đặt vị trí. */
export function isPlaced(layout: SeatMapLayout): boolean {
  if (!layout.canvas) return false;
  const areas = [...layout.zones.flatMap((zone) => zone.blocks), ...(layout.ga_areas ?? [])];
  return areas.length > 0 && areas.every((area) => area.position !== undefined);
}

// ───────────────────────────── Chế độ 1: tự xếp vòng cung ─────────────────────────────

/** Điểm trên cung tâm (0,0): góc 0 là thẳng lên trên, góc âm lệch sang trái. */
function onArc(radius: number, angle: number): [number, number] {
  return [radius * Math.sin(angle), -radius * Math.cos(angle)];
}

function buildArc(layout: SeatMapLayout): SeatMapGeometry {
  const seats: SeatPoint[] = [];
  const blocks: BlockGeometry[] = [];
  const zones: ZoneGeometry[] = [];
  const rowLabels: RowLabel[] = [];
  const all = emptyBounds();
  const stage = arcStage();
  merge(all, stage.bounds);
  let innerRadius = STAGE_RADIUS + ZONE_GAP;

  const gaAreas = buildArcGaAreas(layout.ga_areas ?? [], innerRadius);
  for (const area of gaAreas) merge(all, area.bounds);
  if (gaAreas.length > 0) innerRadius += GA_DEPTH + ZONE_GAP;

  layout.zones.forEach((zone, zi) => {
    // Bề rộng (theo cung, tính ở bán kính trong) của từng block = hàng dài nhất.
    const widths = zone.blocks.map(
      (block) => Math.max(...block.rows.map((row) => row.seats)) * SEAT_SPACING,
    );
    const total = widths.reduce((sum, w) => sum + w, 0) + BLOCK_GAP * (zone.blocks.length - 1);
    // Không để Block trải quá MAX_SPAN: tăng bán kính trong nếu cần.
    const radius = Math.max(innerRadius, total / MAX_SPAN);
    const depth = Math.max(...zone.blocks.map((block) => block.rows.length)) * ROW_SPACING;
    const zoneBounds = emptyBounds();
    let cursor = -total / 2;
    let zoneSeats = 0;

    zone.blocks.forEach((block, bi) => {
      const width = widths[bi] ?? 0;
      const centerArc = cursor + width / 2;
      cursor += width + BLOCK_GAP;
      const blockBounds = emptyBounds();
      const start = seats.length;
      block.rows.forEach((row, ri) => {
        const r = radius + ri * ROW_SPACING;
        // Giữ khoảng cách ghế cố định theo chiều dài cung, căn giữa trong block.
        const centerAngle = centerArc / radius;
        const step = SEAT_SPACING / r;
        const first = centerAngle - ((row.seats - 1) * step) / 2;
        for (let n = 1; n <= row.seats; n += 1) {
          const [x, y] = onArc(r, first + (n - 1) * step);
          seats.push({
            key: seatKey(zi, bi, ri, n),
            x,
            y,
            zone: zi,
            block: bi,
            row: ri,
            seatNo: n,
            rowLabel: row.label,
            ticketClassId: row.ticket_class_id,
          });
          extend(blockBounds, x, y, SEAT_RADIUS);
        }
        // Nhãn hàng đặt bên trái ghế số 1 của Khu đầu Block, để không chen giữa các Khu.
        if (bi === 0) {
          const [lx, ly] = onArc(r, first - 1.6 * step);
          rowLabels.push({ text: row.label, x: lx, y: ly });
        }
        zoneSeats += row.seats;
      });
      blocks.push({
        zone: zi,
        block: bi,
        name: block.name,
        start,
        end: seats.length,
        bounds: blockBounds,
        outline: null,
      });
      merge(zoneBounds, blockBounds);
    });

    zones.push({ index: zi, name: zone.name, bounds: zoneBounds, seatCount: zoneSeats });
    merge(all, zoneBounds);
    innerRadius = radius + depth + ZONE_GAP;
  });

  return { placed: false, seats, gaAreas, blocks, zones, rowLabels, bounds: all, stage, scale: 1 };
}

/**
 * Sân khấu nửa hình tròn phía trên tâm (0, 0), mặt cong hướng về khán đài (ghế có y âm), cạnh
 * phẳng nằm trên trục x. Góc đo từ trục thẳng lên, theo chiều kim đồng hồ: từ trái (-90°) qua
 * đỉnh tới phải (90°).
 */
function arcStage(): LabelledShape {
  const r = STAGE_RADIUS;
  const shape: Shape = {
    kind: "arc",
    innerRadius: 0,
    outerRadius: r,
    startAngle: -Math.PI / 2,
    endAngle: Math.PI / 2,
  };
  const fontSize = r / 4.5;
  return {
    shape,
    center: { x: 0, y: -r / 2.4 + fontSize / 2 },
    labelWidth: r * 2,
    fontSize,
    bounds: { minX: -r, minY: -r, maxX: r, maxY: 0 },
  };
}

function buildArcGaAreas(
  areas: readonly { name: string; ticket_class_id: string }[],
  inner: number,
): GaAreaGeometry[] {
  if (areas.length === 0) return [];
  const outer = inner + GA_DEPTH;
  const mid = inner + GA_DEPTH / 2;
  // Khe giữa hai khu tính theo cung ở bán kính trong, để khe không hẹp lại phía sân khấu.
  const gap = GA_GAP / inner;
  const each = (MAX_SPAN - gap * (areas.length - 1)) / areas.length;
  return areas.map((area, i) => {
    const startAngle = -MAX_SPAN / 2 + i * (each + gap);
    const endAngle = startAngle + each;
    const shape: Shape = {
      kind: "arc",
      innerRadius: inner,
      outerRadius: outer,
      startAngle,
      endAngle,
    };
    const [cx, cy] = onArc(mid, (startAngle + endAngle) / 2);
    const arcLength = mid * each;
    return {
      index: i,
      name: area.name,
      ticketClassId: area.ticket_class_id,
      shape,
      center: { x: cx, y: cy },
      labelWidth: arcLength * 0.9,
      fontSize: labelFont(arcLength),
      bounds: shapeBounds(shape),
    };
  });
}

function labelFont(width: number): number {
  return Math.min(16, Math.max(9, width / 10));
}

// ───────────────────────────── Chế độ 2: theo vị trí ─────────────────────────────

/**
 * Khung cục bộ của một Khu: gốc ở tâm khung, trục chưa xoay. `front` là hướng về sân khấu (một
 * trong bốn trục), `left` là bên trái của người ngồi nhìn về sân khấu. Đơn vị canvas.
 */
interface Frame {
  cx: number;
  cy: number;
  rotation: number;
  front: { x: number; y: number };
  left: { x: number; y: number };
  halfDepth: number;
  halfSpan: number;
  /** Đoạn [từ, đến] theo trục `left` mà hàng ở độ sâu `d` (theo `front`) được phép đặt ghế. */
  chord: (d: number) => [number, number];
}

function frameOf(placement: Placement, stage: { x: number; y: number } | null): Frame {
  const shape = shapeFromPlacement(placement, 1);
  let cx: number;
  let cy: number;
  let rotation = 0;
  let halfW: number;
  let halfH: number;
  if (shape.kind === "polygon") {
    const box = polygonBox(shape.points);
    cx = (box.minX + box.maxX) / 2;
    cy = (box.minY + box.maxY) / 2;
    halfW = (box.maxX - box.minX) / 2;
    halfH = (box.maxY - box.minY) / 2;
  } else {
    cx = shape.x + shape.width / 2;
    cy = shape.y + shape.height / 2;
    rotation = shape.rotation;
    halfW = shape.width / 2;
    halfH = shape.height / 2;
  }

  // Hướng về sân khấu trong khung chưa xoay, làm tròn về trục gần nhất.
  const [vx, vy] = stage ? rotate(stage.x - cx, stage.y - cy, -rotation) : [0, -1];
  const front =
    Math.abs(vx) > Math.abs(vy) ? { x: Math.sign(vx), y: 0 } : { x: 0, y: vy > 0 ? 1 : -1 };
  const left = { x: front.y, y: -front.x };
  const halfDepth = front.x !== 0 ? halfW : halfH;
  const halfSpan = front.x !== 0 ? halfH : halfW;

  const chord = (d: number): [number, number] => {
    if (shape.kind !== "polygon") {
      if (shape.kind === "rect") return [-halfSpan, halfSpan];
      const half = halfSpan * Math.sqrt(Math.max(0, 1 - (d / halfDepth) ** 2));
      return [-half, half];
    }
    // Polygon không xoay: khung cục bộ chỉ dời gốc về tâm khung bao.
    const segments = lineSegmentsInPolygon(
      shape.points,
      { x: cx + front.x * d, y: cy + front.y * d },
      left,
    );
    let best: [number, number] = [-halfSpan, halfSpan];
    let bestWidth = -1;
    for (const segment of segments) {
      if (segment[1] - segment[0] > bestWidth) {
        best = segment;
        bestWidth = segment[1] - segment[0];
      }
    }
    return best;
  };

  return { cx, cy, rotation, front, left, halfDepth, halfSpan, chord };
}

interface RowPlan {
  /** Độ sâu theo `front` (dương = gần sân khấu). */
  depth: number;
  /** Tâm đoạn đặt ghế theo trục `left`. */
  mid: number;
}

interface BlockPlan {
  frame: Frame;
  rows: RowPlan[];
  /** Khoảng cách ghế chung của Khu (đơn vị canvas), để các cột ghế thẳng hàng. */
  pitch: number;
  rowStep: number;
}

function planBlock(rows: readonly { seats: number }[], frame: Frame): BlockPlan {
  const rowStep = (2 * frame.halfDepth) / rows.length;
  let pitch = Infinity;
  const plans = rows.map((row, i) => {
    const depth = frame.halfDepth - (i + 0.5) * rowStep;
    let [from, to] = frame.chord(depth);
    const minWidth = 2 * frame.halfSpan * MIN_CHORD_RATIO;
    if (to - from < minWidth) {
      const center = (from + to) / 2;
      from = center - minWidth / 2;
      to = center + minWidth / 2;
    }
    pitch = Math.min(pitch, (to - from) / row.seats);
    return { depth, mid: (from + to) / 2 };
  });
  return { frame, rows: plans, pitch, rowStep };
}

/** Điểm cục bộ (theo `front`, `left`) → tọa độ canvas. */
function toCanvas(frame: Frame, depth: number, side: number): [number, number] {
  const lx = frame.front.x * depth + frame.left.x * side;
  const ly = frame.front.y * depth + frame.left.y * side;
  const [rx, ry] = rotate(lx, ly, frame.rotation);
  return [frame.cx + rx, frame.cy + ry];
}

function buildPlaced(layout: SeatMapLayout): SeatMapGeometry {
  const canvas = layout.canvas ?? { width: 1, height: 1 };
  const stageShape = layout.stage ? shapeFromPlacement(layout.stage, 1) : null;
  const stageCenter = stageShape ? shapeCenter(stageShape) : null;

  // Lượt 1: xếp hàng/ghế theo đơn vị canvas để tìm hệ số phóng chung.
  const plans = layout.zones.map((zone) =>
    zone.blocks.map((block) =>
      block.position ? planBlock(block.rows, frameOf(block.position, stageCenter)) : null,
    ),
  );
  let scale = 0;
  for (const plan of plans.flat()) {
    if (!plan) continue;
    scale = Math.max(scale, SEAT_SPACING / plan.pitch, ROW_SPACING / plan.rowStep);
  }
  // Chỉ có khu đứng: không có ghế để căn, giữ nguyên đơn vị canvas.
  if (!Number.isFinite(scale) || scale <= 0) scale = 1;

  const all: Bounds = { minX: 0, minY: 0, maxX: canvas.width * scale, maxY: canvas.height * scale };
  const seats: SeatPoint[] = [];
  const blocks: BlockGeometry[] = [];
  const zones: ZoneGeometry[] = [];
  const rowLabels: RowLabel[] = [];
  const labelGap = (1.6 * SEAT_SPACING) / scale;

  // Lượt 2: sinh ghế trong điểm thế giới.
  layout.zones.forEach((zone, zi) => {
    const zoneBounds = emptyBounds();
    let zoneSeats = 0;
    zone.blocks.forEach((block, bi) => {
      const plan = plans[zi]?.[bi];
      const outline = block.position ? shapeFromPlacement(block.position, scale) : null;
      const blockBounds = outline ? shapeBounds(outline) : emptyBounds();
      const start = seats.length;
      block.rows.forEach((row, ri) => {
        const rowPlan = plan?.rows[ri];
        if (!plan || !rowPlan) return;
        // Ghế số 1 ở phía `left` (dương), các ghế sau lùi dần sang phải; căn giữa đoạn của hàng.
        const first = rowPlan.mid + ((row.seats - 1) * plan.pitch) / 2;
        for (let n = 1; n <= row.seats; n += 1) {
          const [x, y] = toCanvas(plan.frame, rowPlan.depth, first - (n - 1) * plan.pitch);
          seats.push({
            key: seatKey(zi, bi, ri, n),
            x: x * scale,
            y: y * scale,
            zone: zi,
            block: bi,
            row: ri,
            seatNo: n,
            rowLabel: row.label,
            ticketClassId: row.ticket_class_id,
          });
          extend(blockBounds, x * scale, y * scale, SEAT_RADIUS);
        }
        const [lx, ly] = toCanvas(plan.frame, rowPlan.depth, first + labelGap);
        rowLabels.push({ text: row.label, x: lx * scale, y: ly * scale });
        zoneSeats += row.seats;
      });
      blocks.push({
        zone: zi,
        block: bi,
        name: block.name,
        start,
        end: seats.length,
        bounds: blockBounds,
        outline,
      });
      merge(zoneBounds, blockBounds);
    });
    zones.push({ index: zi, name: zone.name, bounds: zoneBounds, seatCount: zoneSeats });
    merge(all, zoneBounds);
  });

  const gaAreas: GaAreaGeometry[] = [];
  (layout.ga_areas ?? []).forEach((area, i) => {
    if (!area.position) return;
    const labelled = labelledShape(shapeFromPlacement(area.position, scale));
    merge(all, labelled.bounds);
    gaAreas.push({ index: i, name: area.name, ticketClassId: area.ticket_class_id, ...labelled });
  });

  const stage = layout.stage ? labelledShape(shapeFromPlacement(layout.stage, scale)) : null;
  if (stage) merge(all, stage.bounds);

  return { placed: true, seats, gaAreas, blocks, zones, rowLabels, bounds: all, stage, scale };
}

function labelledShape(shape: PlacedShape): LabelledShape {
  const bounds = shapeBounds(shape);
  // Nhãn không xoay theo hình: lấy bề rộng/cao khung bao để chữ không tràn ra ngoài quá nhiều.
  const width = bounds.maxX - bounds.minX;
  const height = bounds.maxY - bounds.minY;
  const labelWidth = width * (shape.kind === "rect" ? 0.9 : 0.7);
  return {
    shape,
    center: shapeCenter(shape),
    labelWidth,
    // Cỡ chữ theo kích thước hình (đơn vị thế giới tùy hệ số phóng), không theo cỡ cố định.
    fontSize: Math.max(6, Math.min(height / 3, labelWidth / 6)),
    bounds,
  };
}
