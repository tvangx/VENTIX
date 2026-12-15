// Sơ đồ sân bóng có mô hình 3D `football-stadium` (ADR-0039) cho seed-demo. Cùng hình với
// services/event/src/tools/stadium-layout.ts và apps/web/src/mocks/stadium-layout.ts: sửa một chỗ thì
// sửa cả ba. Tên Khu `<tầng><số>` khớp mesh `stand_<khu>` trong mô hình nên phải giữ nguyên.

const TIERS = [
  { sectors: 16, from: 1, to: 16, rows: 10, seats: 24, radius: 650 },
  { sectors: 24, from: 1, to: 24, rows: 10, seats: 20, radius: 815 },
  { sectors: 24, from: 1, to: 24, rows: 14, seats: 24, radius: 1030 },
  { sectors: 24, from: 9, to: 16, rows: 14, seats: 26, radius: 1246 },
];
/** Tầng 4 thấp dần về hai đầu nên các khu ngoài cùng ít ghế hơn. */
const SMALLER_BLOCKS = {
  409: { rows: 3, seats: 20 },
  410: { rows: 9, seats: 22 },
  415: { rows: 9, seats: 22 },
  416: { rows: 3, seats: 20 },
};
const CANVAS = { width: 2840, height: 2660 };
const CENTER = { x: 1420, y: 1220 };
const STRAIGHT = { x: 230, y: 81 };
const SEAT = 12;
const ROW = 14;
const ROW_LABELS = "ABCDEFGHIJKLMN";

export const STADIUM_MODEL_KEY = "football-stadium";
export const STADIUM_TIER_COUNT = TIERS.length;

function onRing(length, radius) {
  const corner = (Math.PI / 2) * radius;
  const { x: a, y: b } = STRAIGHT;
  const sides = [
    { straight: a, from: [0, -b - radius], step: [1, 0] },
    { straight: 2 * b, from: [a + radius, -b], step: [0, 1] },
    { straight: 2 * a, from: [a, b + radius], step: [-1, 0] },
    { straight: 2 * b, from: [-a - radius, b], step: [0, -1] },
    { straight: a, from: [-a, -b - radius], step: [1, 0] },
  ];
  const corners = [
    [a, -b],
    [a, b],
    [-a, b],
    [-a, -b],
  ];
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

const round = (value) => Math.round(value * 100) / 100;

/**
 * Các tầng của sân, tầng 1 trước: mỗi tầng là một Zone gồm nhiều Khu (Block) đặt quanh sân cỏ.
 * Mỗi Khu: tên, các hàng (`label`, `seats` = số ghế) và vị trí trên sơ đồ 2D.
 */
export function stadiumTiers() {
  return TIERS.map((tier, index) => {
    const perimeter = 4 * (STRAIGHT.x + STRAIGHT.y) + 2 * Math.PI * tier.radius;
    return {
      name: `Tầng ${index + 1}`,
      blocks: Array.from({ length: tier.to - tier.from + 1 }, (_, i) => {
        const sector = tier.from + i;
        const number = (index + 1) * 100 + sector;
        const { rows, seats } = SMALLER_BLOCKS[number] ?? tier;
        const size = { width: seats * SEAT, height: rows * ROW };
        const at = onRing(((sector - 0.5) / tier.sectors) * perimeter, tier.radius);
        return {
          name: String(number),
          rows: Array.from({ length: rows }, (_row, r) => ({
            label: ROW_LABELS[r] ?? String(r + 1),
            seats,
          })),
          position: {
            shape: "rect",
            x: round(CENTER.x + at.x - size.width / 2),
            y: round(CENTER.y + at.y - size.height / 2),
            ...size,
            rotation: round(at.angle),
          },
        };
      }),
    };
  });
}

/** Phần layout ngoài các Khu: khung, sân cỏ ở giữa và gắn mesh khán đài với Khu. */
export function stadiumLayoutExtras(zones) {
  return {
    canvas: CANVAS,
    stage: { shape: "rect", x: CENTER.x - 580, y: CENTER.y - 375, width: 1160, height: 750 },
    model_3d: {
      key: STADIUM_MODEL_KEY,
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
