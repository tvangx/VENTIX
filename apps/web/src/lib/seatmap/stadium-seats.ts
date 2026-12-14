// Đặt ghế và dựng bậc cho một khán đài 3D (ADR-0039). Mô hình chỉ có mặt dốc phẳng; hàm này chia mặt
// dốc thành đúng số hàng của Khu trong layout rồi xếp đúng số ghế mỗi hàng: mỗi ghế trong cảnh là một
// ghế bán. Không phụ thuộc three.js để test được.

/** Khoảng cách tối thiểu để ghế giữ cỡ thật (mét); chật hơn thì ghế nhỏ lại cho khỏi dính nhau. */
const FULL_SIZE_PITCH = 0.75;
const FULL_SIZE_DEPTH = 0.8;
/** Khán đài thu hẹp ở một đầu: chỉ xếp ghế ở đoạn hàng còn sâu ít nhất chừng này (mét). */
const MIN_ROW_DEPTH = 0.7;
/** Chừa hai đầu hàng cạnh lối đi (mét). */
const ROW_END_GAP = 0.6;
/** Độ sâu tối thiểu để một lát cắt được tính là khán đài (mét). */
const MIN_STAND_DEPTH = 1;
/** Hàng cuối cách mép trước của tầng trên chừng này (mét). */
const OVERHANG_GAP = 0.3;
/** Một lát sâu hơn các lát lân cận quá chừng này (mét) là bất thường. */
const MAX_DEPTH_JUMP = 1;
/** Số mặt cắt đứng dọc khán đài. */
const SLICES = 18;

/** Số thực mỗi ghế trong `StandSeats.seats`. */
export const SEAT_STRIDE = 5;

export interface StandSeats {
  /**
   * Mỗi ghế `SEAT_STRIDE` số: x, y (mặt bậc), z, góc quay quanh trục Y để ghế (nhìn theo +Z) hướng
   * vào sân, cỡ ghế (1 là cỡ thật). Thứ tự: từ hàng sát sân lên trên, trong hàng theo chiều kim đồng
   * hồ nhìn từ trên xuống.
   */
  seats: Float32Array;
  /** Mép trước ở độ cao bậc đầu tiên, ba số mỗi điểm: chỗ dựng lan can. */
  rail: Float32Array;
  /** Tam giác của các bậc: chín số mỗi tam giác. */
  steps: Float32Array;
}

type Point = [x: number, y: number, z: number];

/**
 * `triangles`: chín số mỗi tam giác, hệ mét, Y hướng lên, tâm sân ở gốc tọa độ. `rowSeats`: số ghế
 * từng hàng, từ hàng sát sân. `above` là các khán đài tầng trên: phần nằm dưới chúng không xếp ghế vì
 * trần thấp, không nhìn thấy sân.
 */
export function furnishStand(
  triangles: ArrayLike<number>,
  rowSeats: readonly number[],
  above: ArrayLike<number> = [],
): StandSeats {
  const slices = sliceStand(triangles, toPoints(above));
  const rows = rowSeats.length;
  if (slices.length < 2 || rows === 0) {
    const none = new Float32Array();
    return { seats: none, rail: none, steps: none };
  }
  const at = (v: number): Point[] => slices.map((slice) => slice(v));
  const edges = Array.from({ length: rows + 1 }, (_, r) => at(r / rows));
  const treads = Array.from({ length: rows }, (_, r) => at((r + 0.5) / rows));

  const seats: number[] = [];
  const steps: number[] = [];
  const quad = (a: Point, b: Point, c: Point, d: Point) =>
    steps.push(...a, ...b, ...c, ...a, ...c, ...d);
  treads.forEach((middle, r) => {
    const front = edges[r] as Point[];
    const back = edges[r + 1] as Point[];
    const raise = (p: Point, k: number): Point => [p[0], (middle[k] as Point)[1], p[2]];
    for (let k = 1; k < slices.length; k += 1) {
      const [f0, f1] = [front[k - 1] as Point, front[k] as Point];
      const [b0, b1] = [back[k - 1] as Point, back[k] as Point];
      // Mặt bậc, rồi vách từ bậc dưới (hoặc mép khán đài) lên bậc này.
      quad(raise(f0, k - 1), raise(f1, k), raise(b1, k), raise(b0, k - 1));
      const below = (p: Point, i: number): Point => {
        const lower = treads[r - 1]?.[i];
        return [p[0], lower ? lower[1] : p[1], p[2]];
      };
      quad(below(f0, k - 1), below(f1, k), raise(f1, k), raise(f0, k - 1));
    }
    seats.push(...seatsAlong(middle, front, back, rowSeats[r] as number));
  });
  const rail = (edges[0] as Point[]).flatMap((p, k) => [p[0], treads[0]?.[k]?.[1] ?? p[1], p[2]]);
  return {
    seats: new Float32Array(seats),
    rail: new Float32Array(rail),
    steps: new Float32Array(steps),
  };
}

/** Xếp `count` ghế cách đều theo mét dọc một hàng (đường gấp khúc). */
function seatsAlong(row: Point[], front: Point[], back: Point[], count: number): number[] {
  const depths = row
    .slice(1)
    .map((_, k) => depthBetween(front.slice(k, k + 2), back.slice(k, k + 2)));
  // Đoạn đủ sâu; không có đoạn nào thì dùng cả hàng.
  let first = depths.findIndex((depth) => depth >= MIN_ROW_DEPTH);
  let last = depths.length - 1;
  if (first < 0) first = 0;
  else while ((depths[last] as number) < MIN_ROW_DEPTH) last -= 1;

  const line = row.slice(first, last + 2);
  const lengths = [0];
  for (let k = 1; k < line.length; k += 1) {
    lengths.push((lengths[k - 1] as number) + flatDistance(line[k - 1] as Point, line[k] as Point));
  }
  const total = lengths[lengths.length - 1] as number;
  const gap = Math.min(ROW_END_GAP, total / 4);
  const pitch = (total - 2 * gap) / count;
  const seats: number[] = [];
  let k = 1;
  for (let i = 0; i < count; i += 1) {
    const s = gap + (i + 0.5) * pitch;
    while (k < line.length - 1 && (lengths[k] as number) < s) k += 1;
    const [a, b] = [line[k - 1] as Point, line[k] as Point];
    const span = (lengths[k] as number) - (lengths[k - 1] as number);
    const t = span > 0 ? (s - (lengths[k - 1] as number)) / span : 0;
    const x = a[0] + (b[0] - a[0]) * t;
    const z = a[2] + (b[2] - a[2]) * t;
    // Pháp tuyến của hàng, chọn phía hướng vào tâm sân.
    let [nx, nz] = [b[2] - a[2], a[0] - b[0]];
    if (nx * x + nz * z > 0) [nx, nz] = [-nx, -nz];
    const depth = depths[first + k - 1] as number;
    const size = Math.min(1, pitch / FULL_SIZE_PITCH, depth / FULL_SIZE_DEPTH);
    seats.push(x, a[1] + (b[1] - a[1]) * t, z, Math.atan2(nx, nz), size);
  }
  return seats;
}

/**
 * Cắt khán đài bằng các mặt phẳng đứng qua tâm sân. Mỗi lát là hàm: tỉ lệ `v` từ mép dưới (0) tới
 * mép trên (1) → điểm trên mặt dốc.
 */
function sliceStand(triangles: ArrayLike<number>, above: Point[]): ((v: number) => Point)[] {
  const points = toPoints(triangles);
  if (points.length === 0) return [];
  const middle = Math.atan2(
    points.reduce((sum, p) => sum + p[2], 0),
    points.reduce((sum, p) => sum + p[0], 0),
  );
  const offsets = points.map((p) => {
    const angle = Math.atan2(p[2], p[0]) - middle;
    return Math.atan2(Math.sin(angle), Math.cos(angle));
  });
  const [from, to] = [Math.min(...offsets), Math.max(...offsets)];
  // Lùi vào một chút: sát mép, lối đi song song làm lát cắt bị hụt.
  const inset = (to - from) * 0.015;
  const cuts = Array.from({ length: SLICES + 1 }, (_, i) => {
    const angle = middle + from + inset + ((to - from - 2 * inset) * i) / SLICES;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const cut = cutAt(points, cos, sin);
    const front = cut[0]?.radius ?? 0;
    const overhang = cutAt(above, cos, sin)[0]?.radius ?? Infinity;
    const end = Math.min(cut[cut.length - 1]?.radius ?? 0, overhang - OVERHANG_GAP);
    return { cos, sin, cut, front, depth: end - front };
  }).filter(({ depth }) => depth >= MIN_STAND_DEPTH);
  const depths = withoutJumps(cuts.map(({ depth }) => depth));
  return cuts.map(({ cos, sin, cut, front }, i) =>
    profileOf(cut, cos, sin, front, depths[i] as number),
  );
}

/**
 * Lối đi giữa hai khu tầng trên là khe hở: lát nào lọt khe thì sâu vọt lên, làm gãy hàng ghế. Thay các
 * lát đó bằng độ sâu nội suy từ hai lát bình thường gần nhất.
 */
function withoutJumps(depths: readonly number[]): number[] {
  const normal = depths.map((depth, i) => {
    const start = Math.max(0, Math.min(i - 3, depths.length - 7));
    const nearby = depths.slice(start, start + 7).sort((a, b) => a - b);
    return depth <= (nearby[Math.floor(nearby.length / 2)] as number) + MAX_DEPTH_JUMP;
  });
  return depths.map((depth, i) => {
    if (normal[i]) return depth;
    const before = normal.lastIndexOf(true, i);
    const after = normal.indexOf(true, i);
    const [a, b] = [before < 0 ? after : before, after < 0 ? before : after];
    const t = b > a ? (i - a) / (b - a) : 0;
    const [from, to] = [depths[a] as number, depths[b] as number];
    return Math.min(depth, from + (to - from) * t);
  });
}

function toPoints(triangles: ArrayLike<number>): Point[] {
  const points: Point[] = [];
  for (let i = 0; i + 2 < triangles.length; i += 3) {
    points.push([triangles[i] as number, triangles[i + 1] as number, triangles[i + 2] as number]);
  }
  return points;
}

/** Giao của các tam giác với nửa mặt phẳng đứng theo hướng (cos, sin), từ trong ra ngoài. */
function cutAt(points: Point[], cos: number, sin: number): { radius: number; y: number }[] {
  const cut: { radius: number; y: number }[] = [];
  for (let i = 0; i + 2 < points.length; i += 3) {
    for (let e = 0; e < 3; e += 1) {
      const p = points[i + e] as Point;
      const q = points[i + ((e + 1) % 3)] as Point;
      const dp = p[2] * cos - p[0] * sin;
      const dq = q[2] * cos - q[0] * sin;
      if (dp >= 0 === dq >= 0) continue;
      const t = dp / (dp - dq);
      const radius = (p[0] + (q[0] - p[0]) * t) * cos + (p[2] + (q[2] - p[2]) * t) * sin;
      if (radius > 0) cut.push({ radius, y: p[1] + (q[1] - p[1]) * t });
    }
  }
  return cut.sort((a, b) => a.radius - b.radius);
}

/** Tỉ lệ 0–1 dọc lát cắt → điểm trên mặt dốc. */
function profileOf(
  cut: { radius: number; y: number }[],
  cos: number,
  sin: number,
  front: number,
  depth: number,
): (v: number) => Point {
  return (v) => {
    const radius = front + depth * v;
    let k = 1;
    while (k < cut.length - 1 && (cut[k] as { radius: number }).radius < radius) k += 1;
    const [a, b] = [cut[k - 1], cut[k]] as [
      { radius: number; y: number },
      { radius: number; y: number },
    ];
    const t = b.radius > a.radius ? (radius - a.radius) / (b.radius - a.radius) : 0;
    return [radius * cos, a.y + (b.y - a.y) * t, radius * sin];
  };
}

const flatDistance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[2] - b[2]);

/** Khoảng cách ngang trung bình giữa hai đường gấp khúc cùng số điểm (diện tích chia chiều dài). */
function depthBetween(front: Point[], back: Point[]): number {
  let area = 0;
  let length = 0;
  for (let k = 1; k < front.length; k += 1) {
    const [a, b, c, d] = [front[k - 1], front[k], back[k], back[k - 1]] as [
      Point,
      Point,
      Point,
      Point,
    ];
    area += Math.abs((c[0] - a[0]) * (d[2] - b[2]) - (d[0] - b[0]) * (c[2] - a[2])) / 2;
    length += (flatDistance(a, b) + flatDistance(d, c)) / 2;
  }
  return length > 0 ? area / length : 0;
}
