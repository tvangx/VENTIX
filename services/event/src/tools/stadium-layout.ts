import type { SeatMapLayout } from "../modules/organizer/seat-map.layout";

// Sơ đồ sân bóng cho sự kiện seed có mô hình 3D `football-stadium` (ADR-0039), cùng hình với
// `apps/web/src/mocks/stadium-layout.ts`: Khu đặt theo `position` quanh sân cỏ, cùng thứ tự và hướng
// với mô hình, số khu tăng theo chiều kim đồng hồ từ giữa khán đài có mái (phía trên sơ đồ). Tên Khu
// `<tầng><số>` khớp tên mesh `stand_<khu>` trong mô hình nên phải giữ nguyên khi sửa.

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

/** Số tầng của sân: sự kiện dùng sơ đồ này cần đúng chừng ấy hạng vé, tầng 1 trước. */
export const STADIUM_TIER_COUNT = TIERS.length;

/** Khu theo thứ tự layout, kèm số hàng và số ghế mỗi hàng. */
const blocksOf = (tier: Tier, index: number) =>
  Array.from({ length: tier.to - tier.from + 1 }, (_, i) => {
    const number = (index + 1) * 100 + tier.from + i;
    const { rows, seats } = SMALLER_BLOCKS[number] ?? tier;
    return { number, sector: tier.from + i, rows, seats };
  });

/** Số ghế của từng tầng, tầng 1 trước. */
export function stadiumTierSeats(): number[] {
  return TIERS.map((tier, index) =>
    blocksOf(tier, index).reduce((sum, block) => sum + block.rows * block.seats, 0),
  );
}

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

/** `classIds`: hạng vé của tầng 1 tới tầng 4, đủ {@link STADIUM_TIER_COUNT} phần tử. */
export function stadiumLayout(classIds: readonly string[]): SeatMapLayout {
  if (classIds.length !== STADIUM_TIER_COUNT) {
    throw new Error(`stadiumLayout needs ${STADIUM_TIER_COUNT} ticket classes`);
  }
  const zones = TIERS.map((tier, index) => {
    const perimeter = 4 * (STRAIGHT.x + STRAIGHT.y) + 2 * Math.PI * tier.radius;
    const ticketClassId = classIds[index] as string;
    return {
      name: `Tầng ${index + 1}`,
      blocks: blocksOf(tier, index).map(({ number, sector, rows, seats }) => {
        const size = { width: seats * SEAT, height: rows * ROW };
        const at = onRing(((sector - 0.5) / tier.sectors) * perimeter, tier.radius);
        return {
          name: String(number),
          rows: Array.from({ length: rows }, (_row, r) => ({
            label: ROW_LABELS[r] ?? String(r + 1),
            seats,
            ticket_class_id: ticketClassId,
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
