import { describe, expect, it } from "vitest";
import { buildBuckets, inPeriod, periodLabel, periodValue, sumPeriod, vnDate } from "./period";

const ROWS = [
  { date: "2025-12-31", sold: 1, revenue_vnd: "100" },
  { date: "2026-02-28", sold: 2, revenue_vnd: "200" },
  { date: "2026-03-01", sold: 3, revenue_vnd: "300" },
  { date: "2026-04-01", sold: 4, revenue_vnd: "400" },
];

describe("kỳ doanh thu", () => {
  it("ngày tính theo giờ Việt Nam", () => {
    expect(vnDate(Date.parse("2026-12-31T16:59:59Z"))).toBe("2026-12-31");
    expect(vnDate(Date.parse("2026-12-31T17:00:00Z"))).toBe("2027-01-01");
  });

  it.each([
    ["day", "2026-03-01", "ngày 01/03/2026", 300],
    ["month", "2026-03", "tháng 03/2026", 300],
    ["quarter", "2026-Q1", "quý 1/2026", 500],
    ["year", "2026", "năm 2026", 900],
  ] as const)("%s: giá trị, nhãn và tổng", (unit, value, label, revenue) => {
    expect(periodValue(unit, "2026-03-01")).toBe(value);
    expect(periodLabel({ unit, value })).toBe(label);
    expect(sumPeriod(ROWS, { unit, value }).revenue).toBe(revenue);
  });

  it("ranh giới quý: 31/3 thuộc quý 1, 1/4 thuộc quý 2", () => {
    const q1 = { unit: "quarter", value: "2026-Q1" } as const;
    expect(inPeriod("2026-03-31", q1)).toBe(true);
    expect(inPeriod("2026-04-01", q1)).toBe(false);
    expect(inPeriod("2026-04-01", null)).toBe(true);
  });

  it("cột biểu đồ phủ đủ kỳ, cả năm nhuận và quý 92 ngày; cả năm gộp theo tháng", () => {
    const count = (unit: "day" | "month" | "quarter" | "year", value: string) =>
      buildBuckets(ROWS, { unit, value }, 0).length;
    expect(count("day", "2026-03-01")).toBe(1);
    expect(count("month", "2028-02")).toBe(29);
    expect(count("quarter", "2026-Q1")).toBe(90);
    expect(count("quarter", "2026-Q3")).toBe(92);
    const year = buildBuckets(ROWS, { unit: "year", value: "2026" }, 0);
    expect(year.map((bucket) => bucket.revenue)).toEqual([0, 200, 300, 400, ...Array(8).fill(0)]);
  });

  it("không chọn kỳ: 30 ngày gần nhất, kết thúc ở hôm nay", () => {
    const buckets = buildBuckets(ROWS, null, Date.parse("2026-03-10T05:00:00Z"));
    expect(buckets).toHaveLength(30);
    expect(buckets[29]?.label).toBe("10/03");
    expect(buckets.reduce((sum, bucket) => sum + bucket.revenue, 0)).toBe(500);
  });
});
