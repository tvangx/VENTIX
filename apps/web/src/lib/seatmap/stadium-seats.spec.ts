import { describe, expect, it } from "vitest";
import { furnishStand, SEAT_STRIDE } from "./stadium-seats";

type P = [number, number, number];
const quad = (a: P, b: P, c: P, d: P) => [...a, ...b, ...c, ...a, ...c, ...d];
/** Khán đài phía Z dương, hai bên cắt theo tia từ tâm sân như mô hình: sâu 16 m, cao 1–9 m. */
const STAND = quad([-15, 1, 40], [15, 1, 40], [21, 9, 56], [-21, 9, 56]);
const ROWS = [20, 24, 24, 30];

const rowsOf = (seats: Float32Array, counts: number[]) => {
  let i = 0;
  return counts.map((count) =>
    Array.from({ length: count }, () => {
      i += SEAT_STRIDE;
      return [...seats.slice(i - SEAT_STRIDE, i)] as [number, number, number, number, number];
    }),
  );
};

describe("xếp ghế lên khán đài 3D", () => {
  const { seats, steps, rail } = furnishStand(STAND, ROWS);
  const rows = rowsOf(seats, ROWS);

  it("đúng số ghế từng hàng của layout, hàng sau cao hơn hàng trước", () => {
    expect(seats).toHaveLength(98 * SEAT_STRIDE);
    for (const row of rows) {
      const [first] = row;
      for (const seat of row) expect(seat[1]).toBeCloseTo(first?.[1] ?? 0, 3);
    }
    const heights = rows.map((row) => row[0]?.[1] ?? 0);
    expect([...heights].sort((a, b) => a - b)).toEqual(heights);
    expect(heights[0]).toBeGreaterThan(1);
    expect(heights[3]).toBeLessThan(9);
  });

  it("ghế cách đều, không dính nhau, nằm trong khán đài và quay vào sân", () => {
    for (const row of rows) {
      const gaps = row.slice(1).map((seat, i) => {
        const previous = row[i] as number[];
        return Math.hypot(seat[0] - (previous[0] ?? 0), seat[2] - (previous[2] ?? 0));
      });
      expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(0.02);
      expect(Math.min(...gaps)).toBeGreaterThan(0.75);
      for (const [x, , z, yaw, size] of row) {
        expect(Math.abs(x)).toBeLessThan(21);
        expect(z).toBeGreaterThan(40);
        expect(z).toBeLessThan(56);
        expect(Math.cos(yaw)).toBeCloseTo(-1, 3);
        expect(size).toBe(1);
      }
    }
  });

  it("trong hàng đi theo chiều kim đồng hồ nhìn từ trên xuống", () => {
    // Khán đài ở phía dưới khi nhìn từ trên (X phải, Z xuống): kim đồng hồ đi từ phải sang trái.
    expect(rows[0]?.[0]?.[0]).toBeGreaterThan(0);
    expect(rows[0]?.[19]?.[0]).toBeLessThan(0);
  });

  it("hàng quá đông thì ghế nhỏ lại thay vì chồng lên nhau", () => {
    const [row] = rowsOf(furnishStand(STAND, [100]).seats, [100]);
    const gap = Math.hypot(
      (row?.[1]?.[0] ?? 0) - (row?.[0]?.[0] ?? 0),
      (row?.[1]?.[2] ?? 0) - (row?.[0]?.[2] ?? 0),
    );
    // Ghế rộng 0,54 m ở cỡ thật.
    expect((row?.[0]?.[4] ?? 1) * 0.54).toBeLessThan(gap);
  });

  it("không xếp ghế ở phần nằm dưới tầng trên, vẫn đủ số ghế", () => {
    const above = quad([-25, 9, 50], [25, 9, 50], [32, 20, 64], [-32, 20, 64]);
    const covered = furnishStand(STAND, ROWS, above).seats;
    expect(covered).toHaveLength(seats.length);
    for (let i = 2; i < covered.length; i += SEAT_STRIDE) expect(covered[i]).toBeLessThan(50);
  });

  it("khe hở giữa hai khu tầng trên không làm gãy hàng ghế", () => {
    const above = [
      ...quad([-25, 9, 50], [-0.4, 9, 50], [-0.5, 20, 64], [-32, 20, 64]),
      ...quad([0.4, 9, 50], [25, 9, 50], [32, 20, 64], [0.5, 20, 64]),
    ];
    const covered = rowsOf(furnishStand(STAND, ROWS, above).seats, ROWS);
    for (const row of covered) {
      const depths = row.map((seat) => seat[2]);
      expect(Math.max(...depths) - Math.min(...depths)).toBeLessThan(1);
    }
  });

  it("có mặt bậc, vách cho mỗi hàng và lan can; mặt rỗng thì không có gì", () => {
    expect(steps.length % 9).toBe(0);
    expect(steps.length / 9).toBeGreaterThanOrEqual(ROWS.length * 4);
    expect([...steps].every(Number.isFinite)).toBe(true);
    expect(rail.length / 3).toBeGreaterThan(2);
    expect(furnishStand([], ROWS).seats).toHaveLength(0);
  });
});
