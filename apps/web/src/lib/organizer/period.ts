// Bộ lọc doanh thu theo ngày, tháng, quý, năm (giờ Việt Nam, UTC+7 không có giờ mùa hè).

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 86_400_000;

export type PeriodUnit = "day" | "month" | "quarter" | "year";

/** `value`: "2026-12-05" (ngày), "2026-12" (tháng), "2026-Q4" (quý), "2026" (năm). */
export interface Period {
  unit: PeriodUnit;
  value: string;
}

/** Ngày (YYYY-MM-DD) theo giờ Việt Nam của mốc thời gian. */
export function vnDate(ms: number): string {
  return new Date(ms + VN_OFFSET_MS).toISOString().slice(0, 10);
}

/** Giá trị của kỳ chứa ngày YYYY-MM-DD. */
export function periodValue(unit: PeriodUnit, date: string): string {
  if (unit === "day") return date;
  if (unit === "month") return date.slice(0, 7);
  if (unit === "year") return date.slice(0, 4);
  return `${date.slice(0, 4)}-Q${Math.ceil(Number(date.slice(5, 7)) / 3)}`;
}

/** Ngày có nằm trong kỳ không; không chọn kỳ (`null`) thì mọi ngày đều nằm trong. */
export function inPeriod(date: string, period: Period | null): boolean {
  return period === null || periodValue(period.unit, date) === period.value;
}

/** "ngày 05/12/2026", "tháng 12/2026", "quý 4/2026", "năm 2026". */
export function periodLabel({ unit, value }: Period): string {
  const [year = "", part = "", day = ""] = value.split("-");
  if (unit === "day") return `ngày ${day}/${part}/${year}`;
  if (unit === "month") return `tháng ${part}/${year}`;
  if (unit === "quarter") return `quý ${part.slice(1)}/${year}`;
  return `năm ${year}`;
}

export interface DailyRow {
  date: string;
  sold: number;
  revenue_vnd: string;
}

/** Một cột của biểu đồ: một ngày, hoặc một tháng khi xem cả năm. */
export interface Bucket {
  key: string;
  /** Nhãn ngắn trên trục ("05/12", "12/2026"). */
  label: string;
  revenue: number;
  sold: number;
}

/** Mọi ngày từ `from` đủ `count` ngày (YYYY-MM-DD). */
function daysFrom(from: string, count: number): string[] {
  const start = Date.parse(`${from}T00:00:00Z`);
  return Array.from({ length: count }, (_, i) =>
    new Date(start + i * DAY_MS).toISOString().slice(0, 10),
  );
}

/** Ngày đầu của kỳ. */
function firstDay({ unit, value }: Period): string {
  if (unit === "day") return value;
  if (unit === "month") return `${value}-01`;
  if (unit === "year") return `${value}-01-01`;
  const month = (Number(value.slice(6)) - 1) * 3 + 1;
  return `${value.slice(0, 4)}-${String(month).padStart(2, "0")}-01`;
}

/** Các cột của kỳ, gồm cả ngày (tháng) không bán được vé. Không chọn kỳ: `recentDays` ngày gần nhất. */
export function buildBuckets(
  rows: readonly DailyRow[],
  period: Period | null,
  now: number,
  recentDays = 30,
): Bucket[] {
  const byMonth = period?.unit === "year";
  const keys = byMonth
    ? Array.from({ length: 12 }, (_, i) => `${period.value}-${String(i + 1).padStart(2, "0")}`)
    : period
      ? daysFrom(firstDay(period), 92).filter((date) => inPeriod(date, period))
      : daysFrom(vnDate(now - (recentDays - 1) * DAY_MS), recentDays);
  const buckets = new Map(
    keys.map((key): [string, Bucket] => {
      const [year = "", month = "", day = ""] = key.split("-");
      return [
        key,
        { key, label: byMonth ? `${month}/${year}` : `${day}/${month}`, revenue: 0, sold: 0 },
      ];
    }),
  );
  for (const row of rows) {
    const bucket = buckets.get(byMonth ? row.date.slice(0, 7) : row.date);
    if (!bucket) continue;
    bucket.revenue += Number(row.revenue_vnd);
    bucket.sold += row.sold;
  }
  return [...buckets.values()];
}

/** Tổng vé và doanh thu của các ngày nằm trong kỳ. */
export function sumPeriod(rows: readonly DailyRow[], period: Period | null) {
  const inside = rows.filter((row) => inPeriod(row.date, period));
  return {
    revenue: inside.reduce((sum, row) => sum + Number(row.revenue_vnd), 0),
    sold: inside.reduce((sum, row) => sum + row.sold, 0),
  };
}
