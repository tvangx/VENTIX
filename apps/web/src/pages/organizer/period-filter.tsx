import { Button } from "@/components/ui/button";
import { periodValue, type Period, type PeriodUnit } from "@/lib/organizer/period";

const UNITS: readonly { unit: PeriodUnit | null; label: string }[] = [
  { unit: null, label: "Tất cả" },
  { unit: "day", label: "Ngày" },
  { unit: "month", label: "Tháng" },
  { unit: "quarter", label: "Quý" },
  { unit: "year", label: "Năm" },
];
/** Số năm gần nhất chọn được. */
const YEARS = 5;

const CONTROL =
  "h-11 cursor-pointer rounded-[0.75rem] border-0 border-b-4 border-input bg-field px-3 pt-1 text-base outline-none focus-visible:ring-[3px] focus-visible:ring-ring/60";

/** Lọc doanh thu theo ngày, tháng, quý hoặc năm; `null` là toàn bộ thời gian. */
export function PeriodFilter({
  value,
  today,
  onChange,
}: {
  value: Period | null;
  /** Hôm nay theo giờ Việt Nam (YYYY-MM-DD). */
  today: string;
  onChange: (period: Period | null) => void;
}) {
  const thisYear = Number(today.slice(0, 4));
  const years = Array.from({ length: YEARS }, (_, i) => String(thisYear - i));
  const year = value?.value.slice(0, 4) ?? "";
  const part = value?.value.slice(5) ?? "";

  return (
    <div role="group" aria-label="Lọc theo thời gian" className="flex flex-wrap items-center gap-3">
      <div className="flex flex-wrap gap-1.5">
        {UNITS.map(({ unit, label }) => {
          const active = (value?.unit ?? null) === unit;
          return (
            <Button
              key={label}
              type="button"
              size="sm"
              variant={active ? "default" : "outline"}
              aria-pressed={active}
              onClick={() => onChange(unit && { unit, value: periodValue(unit, today) })}
            >
              {label}
            </Button>
          );
        })}
      </div>
      {value?.unit === "day" ? (
        <input
          type="date"
          aria-label="Chọn ngày"
          max={today}
          value={value.value}
          // Xóa ô ngày thì giữ ngày đang chọn.
          onChange={(e) => e.target.value && onChange({ unit: "day", value: e.target.value })}
          className={CONTROL}
        />
      ) : null}
      {value?.unit === "month" ? (
        <select
          aria-label="Chọn tháng"
          value={part}
          onChange={(e) => onChange({ unit: "month", value: `${year}-${e.target.value}` })}
          className={CONTROL}
        >
          {Array.from({ length: 12 }, (_, i) => (
            <option key={i} value={String(i + 1).padStart(2, "0")}>
              Tháng {i + 1}
            </option>
          ))}
        </select>
      ) : null}
      {value?.unit === "quarter" ? (
        <select
          aria-label="Chọn quý"
          value={part}
          onChange={(e) => onChange({ unit: "quarter", value: `${year}-${e.target.value}` })}
          className={CONTROL}
        >
          {[1, 2, 3, 4].map((quarter) => (
            <option key={quarter} value={`Q${quarter}`}>
              Quý {quarter}
            </option>
          ))}
        </select>
      ) : null}
      {value && value.unit !== "day" ? (
        <select
          aria-label="Chọn năm"
          value={year}
          onChange={(e) =>
            onChange({
              unit: value.unit,
              value: value.unit === "year" ? e.target.value : `${e.target.value}-${part}`,
            })
          }
          className={CONTROL}
        >
          {years.map((option) => (
            <option key={option} value={option}>
              Năm {option}
            </option>
          ))}
        </select>
      ) : null}
    </div>
  );
}
