import type { SeatMapLayout } from "@/lib/seatmap/layout";

// Sơ đồ sân bóng cho sự kiện mẫu có mô hình 3D `football-stadium` (ADR-0039). Khu đặt theo `position`
// quanh sân cỏ, cùng thứ tự và hướng với mô hình: số khu tăng theo chiều kim đồng hồ từ giữa khán đài
// có mái (phía trên sơ đồ).

/** Sự kiện bóng đá mẫu: sơ đồ sân vận động có mô hình 3D. */
export const FOOTBALL_EVENT_ID = "30000000-0000-4000-8000-000000000006";

interface Tier {
  /** Số cung chia đều quanh sân và các cung có khán đài. */
  sectors: number;
  from: number;
  to: number;
  /** Số hàng và số ghế mỗi hàng, vừa với khán đài trong mô hình (ghế cách nhau khoảng 1 m). */
  rows: number;
  seats: number;
  /** Bán kính góc của vòng đi qua giữa tầng. */
  radius: number;
}

const TIERS: readonly Tier[] = [
  { sectors: 16, from: 1, to: 16, rows: 10, seats: 24, radius: 650 },
  { sectors: 24, from: 1, to: 24, rows: 10, seats: 20, radius: 815 },
  { sectors: 24, from: 1, to: 24, rows: 14, seats: 24, radius: 1030 },
  { sectors: 24, from: 9, to: 16, rows: 14, seats: 26, radius: 1246 },
];
/** Tầng 4 thấp dần về hai đầu nên các khu ngoài cùng ít ghế hơn. */
const SMALLER_BLOCKS: Readonly<Record<number, { rows: number; seats: number }>> = {
  409: { rows: 3, seats: 20 },
  410: { rows: 9, seats: 22 },
  415: { rows: 9, seats: 22 },
  416: { rows: 3, seats: 20 },
};
const CANVAS = { width: 2840, height: 2660 };
const CENTER = { x: 1420, y: 1220 };
/** Nửa đoạn thẳng của vòng: ngang (dọc theo sân) và dọc. */
const STRAIGHT = { x: 230, y: 81 };
const SEAT = 12;
const ROW = 14;
const ROW_LABELS = "ABCDEFGHIJKLMN";

/** Khu theo thứ tự layout, kèm số hàng và số ghế mỗi hàng. */
const blocksOf = (tier: Tier, index: number) =>
  Array.from({ length: tier.to - tier.from + 1 }, (_, i) => {
    const number = (index + 1) * 100 + tier.from + i;
    const { rows, seats } = SMALLER_BLOCKS[number] ?? tier;
    return { number, sector: tier.from + i, rows, seats };
  });

/**
 * Tâm và góc (độ, theo chiều kim đồng hồ) của điểm cách đầu vòng `length`; vòng là hình chữ nhật bo
 * góc, bắt đầu từ giữa cạnh trên. Góc 0 là Khu ở cạnh trên.
 */
function onRing(length: number, radius: number): { x: number; y: number; angle: number } {
  const corner = (Math.PI / 2) * radius;
  const { x: a, y: b } = STRAIGHT;
  const sides = [
    { straight: a, from: [0, -b - radius], step: [1, 0] },
    { straight: 2 * b, from: [a + radius, -b], step: [0, 1] },
    { straight: 2 * a, from: [a, b + radius], step: [-1, 0] },
    { straight: 2 * b, from: [-a - radius, b], step: [0, -1] },
    { straight: a, from: [-a, -b - radius], step: [1, 0] },
  ] as const;
  const corners = [
    [a, -b],
    [a, b],
    [-a, b],
    [-a, -b],
  ] as const;
  let left = length;
  for (const [i, side] of sides.entries()) {
    if (left <= side.straight) {
      const [x, y] = side.from;
      return { x: x + side.step[0] * left, y: y + side.step[1] * left, angle: (i % 4) * 90 };
    }
    left -= side.straight;
    const center = corners[i];
    if (center && left <= corner) {
      const turned = i * 90 + (left / corner) * 90;
      const radians = (turned * Math.PI) / 180;
      return {
        x: center[0] + radius * Math.sin(radians),
        y: center[1] - radius * Math.cos(radians),
        angle: turned,
      };
    }
    left -= corner;
  }
  return { x: 0, y: -b - radius, angle: 0 };
}

const round = (value: number) => Math.round(value * 100) / 100;

/** `classIds`: hạng vé của tầng 1 tới tầng 4. */
export function stadiumLayout(classIds: readonly string[]): SeatMapLayout {
  const zones = TIERS.map((tier, index) => {
    const floor = index + 1;
    const perimeter = 4 * (STRAIGHT.x + STRAIGHT.y) + 2 * Math.PI * tier.radius;
    return {
      name: `Tầng ${floor}`,
      blocks: blocksOf(tier, index).map(({ number, sector, rows, seats }) => {
        const size = { width: seats * SEAT, height: rows * ROW };
        const at = onRing(((sector - 0.5) / tier.sectors) * perimeter, tier.radius);
        return {
          name: String(number),
          rows: Array.from({ length: rows }, (_row, r) => ({
            label: ROW_LABELS[r] ?? String(r + 1),
            seats,
            ticket_class_id: classIds[index] ?? "",
          })),
          position: {
            shape: "rect" as const,
            x: round(CENTER.x + at.x - size.width / 2),
            y: round(CENTER.y + at.y - size.height / 2),
            ...size,
            rotation: round(at.angle),
          },
        };
      }),
    };
  });
  return {
    canvas: CANVAS,
    stage: { shape: "rect", x: CENTER.x - 580, y: CENTER.y - 375, width: 1160, height: 750 },
    zones,
    model_3d: {
      key: "football-stadium",
      stands: zones.flatMap((zone) =>
        zone.blocks.map((block) => ({
          mesh: `stand_${block.name}`,
          zone: zone.name,
          block: block.name,
        })),
      ),
    },
  };
}

/**
 * Ghế thứ `index` (thứ tự layout) đã bán sẵn chưa: mỗi khu bán một mức từ 0 tới 85%, khu 305 và 412
 * hết ghế, để thấy màu theo ghế trống trên mô hình 3D.
 */
export function isStadiumSeatSold(index: number): boolean {
  let rest = index;
  for (const { number, rows, seats } of TIERS.flatMap(blocksOf)) {
    if (rest < rows * seats) {
      return number === 305 || number === 412 || (index * 7) % 20 < (number * 7) % 18;
    }
    rest -= rows * seats;
  }
  return false;
}
