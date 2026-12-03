import { describe, expect, it } from "vitest";
import type { Placement } from "@/lib/seatmap/layout";
import { findOverlaps, gridStep, snap } from "./placement-checks";

const rect = (x: number, y: number, width = 100, height = 100, rotation?: number): Placement => ({
  shape: "rect",
  x,
  y,
  width,
  height,
  ...(rotation === undefined ? {} : { rotation }),
});
const overlap = (a: Placement, b: Placement) =>
  findOverlaps([{ placement: a }, { placement: b }]).length === 1;

describe("lưới bắt dính", () => {
  it("bước lưới lớn dần theo canvas, không quá 100 ô", () => {
    expect(gridStep({ width: 400, height: 300 })).toBe(5);
    expect(gridStep({ width: 1000, height: 600 })).toBe(10);
    expect(gridStep({ width: 800, height: 1500 })).toBe(20);
    expect(gridStep({ width: 10_000, height: 10_000 })).toBe(100);
  });

  it("làm tròn về vạch gần nhất; tắt thì giữ nguyên", () => {
    expect(snap(14, 10)).toBe(10);
    expect(snap(16, 10)).toBe(20);
    expect(snap(14.3, null)).toBe(14.3);
  });
});

describe("cảnh báo chồng lấn", () => {
  it("chồng một phần, nằm trọn bên trong, trùng khít đều báo", () => {
    expect(overlap(rect(0, 0), rect(90, 90))).toBe(true);
    expect(overlap(rect(0, 0), rect(40, 40, 20, 20))).toBe(true);
    expect(overlap(rect(0, 0), rect(0, 0))).toBe(true);
  });

  it("rời nhau hoặc chỉ chạm cạnh thì không báo", () => {
    expect(overlap(rect(0, 0), rect(200, 0))).toBe(false);
    expect(overlap(rect(0, 0), rect(100, 0))).toBe(false);
    expect(overlap(rect(0, 0), rect(0, 100))).toBe(false);
  });

  it("tính theo hình thật đã xoay, không theo khung bao", () => {
    // Hình thoi (vuông xoay 45°) không chạm ô ở góc khung bao của nó.
    expect(overlap(rect(100, 100, 100, 100, 45), rect(80, 80, 25, 25))).toBe(false);
    expect(overlap(rect(100, 100, 100, 100, 45), rect(50, 140, 25, 20))).toBe(false);
    expect(overlap(rect(100, 100, 100, 100, 45), rect(70, 140, 25, 20))).toBe(true);
    const ellipse: Placement = { shape: "ellipse", x: 0, y: 0, width: 100, height: 100 };
    expect(overlap(ellipse, rect(90, 90))).toBe(false);
    expect(overlap(ellipse, rect(70, 70))).toBe(true);
  });

  it("khu nằm trong lòng chữ U không bị coi là chồng", () => {
    const u: Placement = {
      shape: {
        polygon: [
          [0, 0],
          [50, 0],
          [50, 200],
          [250, 200],
          [250, 0],
          [300, 0],
          [300, 250],
          [0, 250],
        ],
      },
    };
    expect(overlap(u, rect(100, 50))).toBe(false);
    expect(overlap(u, rect(100, 120))).toBe(true);
  });

  it("trả về đúng cặp, giữ thứ tự danh sách", () => {
    const items = [
      { id: "a", placement: rect(0, 0) },
      { id: "b", placement: rect(300, 0) },
      { id: "c", placement: rect(50, 50) },
    ];
    expect(findOverlaps(items).map(([a, b]) => [a.id, b.id])).toEqual([["a", "c"]]);
  });
});
