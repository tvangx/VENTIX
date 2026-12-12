import { useId, useState, type ReactNode } from "react";
import { RotateCcw, Search, X } from "lucide-react";
import { RangeSlider } from "@/components/ui/range-slider";
import { formatCompactVnd } from "@/lib/catalog/format";
import { cn } from "@/lib/utils";
import {
  DATE_LABELS,
  DATE_PRESETS,
  PRICE_BANDS,
  PRICE_SLIDER_MAX,
  PRICE_SLIDER_STEP,
  priceFromSlider,
  priceRange,
  priceToSlider,
  SALE_STATUS_OPTIONS,
  type DatePreset,
  type ExploreFilters,
  type PriceBand,
  type SaleStatus,
} from "@/lib/catalog/filters";
import { normalize, PROVINCE_BY_SLUG, PROVINCES, type Region } from "@/lib/catalog/provinces";

// Cuống lọc dạng cuống vé (V-105 "Khám phá"): bấm cuống mở bảng chọn ngay bên dưới.
// Ngày, giá vé, tình trạng bán do event-service lọc (S-204); tỉnh/thành lọc ở trình duyệt.

type Panel = "province" | "date" | "price" | "status";

const STUBS: { key: Panel; name: string; tone: string; tilt: string }[] = [
  {
    key: "province",
    name: "Tỉnh/thành",
    tone: "bg-primary text-primary-foreground",
    tilt: "rotate-1",
  },
  { key: "date", name: "Ngày", tone: "bg-tier-3 text-tier-3-foreground", tilt: "-rotate-1" },
  { key: "price", name: "Giá vé", tone: "bg-card text-card-foreground", tilt: "rotate-[1.5deg]" },
  {
    key: "status",
    name: "Tình trạng",
    tone: "bg-tier-1 text-tier-1-foreground",
    tilt: "-rotate-[1.5deg]",
  },
];

const PANEL_TITLES: Record<Panel, string> = {
  province: "Ở tỉnh, thành phố nào?",
  date: "Đi vào ngày nào?",
  price: "Mỗi vé khoảng bao nhiêu?",
  status: "Tình trạng vé",
};

interface FilterBarProps {
  filters: ExploreFilters;
  onChange: (next: Partial<ExploreFilters>) => void;
  onReset: () => void;
}

function dateValue(filters: ExploreFilters): string {
  if (!filters.date) return "Mọi ngày";
  if (filters.date !== "range") return DATE_LABELS[filters.date];
  const show = (day: string) => day.split("-").reverse().slice(0, 2).join(".");
  if (filters.from && filters.to) return `${show(filters.from)} – ${show(filters.to)}`;
  return filters.from ? `Từ ${show(filters.from)}` : `Đến ${show(filters.to ?? "")}`;
}

function priceValue(price: string | null): string {
  const range = priceRange(price);
  if (!range) return "Mọi mức";
  if (price !== null && Object.hasOwn(PRICE_BANDS, price)) {
    return PRICE_BANDS[price as PriceBand].label;
  }
  if (range.min === undefined) return `Đến ${formatCompactVnd(range.max ?? 0)}`;
  if (range.max === undefined) return `Từ ${formatCompactVnd(range.min)}`;
  return `${formatCompactVnd(range.min)} – ${formatCompactVnd(range.max)}`;
}

export function FilterBar({ filters, onChange, onReset }: FilterBarProps) {
  const [open, setOpen] = useState<Panel | null>(null);
  const panelId = useId();
  const values: Record<Panel, string> = {
    province: (filters.province && PROVINCE_BY_SLUG.get(filters.province)?.name) || "Toàn quốc",
    date: dateValue(filters),
    price: priceValue(filters.price),
    status: filters.status ? SALE_STATUS_OPTIONS[filters.status] : "Tất cả",
  };

  return (
    <div className="relative">
      <div
        role="toolbar"
        aria-label="Bộ lọc"
        className="flex flex-wrap items-center gap-3 md:gap-5"
      >
        {STUBS.map((stub) => (
          <button
            key={stub.key}
            type="button"
            aria-expanded={open === stub.key}
            aria-controls={open === stub.key ? panelId : undefined}
            onClick={() => setOpen(open === stub.key ? null : stub.key)}
            className={cn(
              "relative flex min-w-[8.25rem] cursor-pointer flex-col gap-1 px-[1.125rem] pt-3.5 pb-4 text-left outline-none transition-transform duration-200 hover:-translate-y-1 hover:rotate-0 focus-visible:ring-4 focus-visible:ring-ring motion-reduce:transition-none md:min-w-[11.25rem]",
              stub.tone,
              stub.tilt,
              open === stub.key && "rotate-0 ring-2 ring-foreground",
            )}
          >
            <span className="text-[0.8125rem] font-semibold">{stub.name}</span>
            <span className="text-xl leading-none font-extrabold tracking-[-0.03em] whitespace-nowrap">
              {values[stub.key]}
            </span>
            <span
              aria-hidden="true"
              className="absolute top-1/2 -left-2 -mt-2 size-4 rounded-full bg-background"
            />
            <span
              aria-hidden="true"
              className="absolute top-1/2 -right-2 -mt-2 size-4 rounded-full bg-background"
            />
          </button>
        ))}
        <button
          type="button"
          onClick={() => {
            setOpen(null);
            onReset();
          }}
          className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-full border-[3px] border-primary px-4 text-sm font-extrabold outline-none transition-colors hover:bg-primary hover:text-primary-foreground focus-visible:ring-4 focus-visible:ring-ring"
        >
          <RotateCcw aria-hidden="true" className="size-4" />
          Đặt lại
        </button>
      </div>

      {open ? (
        <section
          id={panelId}
          aria-label={PANEL_TITLES[open]}
          className="mt-5 flex flex-col gap-5 bg-card p-5 text-card-foreground md:p-7 rounded-[1.125rem]"
        >
          <div className="flex items-center justify-between gap-4 border-b-[3px] border-dashed border-foreground pb-4">
            <h2 className="m-0 text-2xl font-extrabold tracking-[-0.03em] md:text-[1.75rem]">
              {PANEL_TITLES[open]}
            </h2>
            <button
              type="button"
              onClick={() => setOpen(null)}
              aria-label="Đóng bảng lọc"
              className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full bg-secondary text-secondary-foreground outline-none transition-transform hover:rotate-90 focus-visible:ring-4 focus-visible:ring-ring"
            >
              <X aria-hidden="true" className="size-5" />
            </button>
          </div>
          {open === "province" ? (
            <ProvincePanel
              value={filters.province}
              onChange={(province) => {
                onChange({ province });
                setOpen(null);
              }}
            />
          ) : null}
          {open === "date" ? <DatePanel filters={filters} onChange={onChange} /> : null}
          {open === "price" ? (
            <div className="flex flex-col gap-6">
              <RangeSlider
                value={priceToSlider(filters.price)}
                max={PRICE_SLIDER_MAX}
                step={PRICE_SLIDER_STEP}
                labels={["Giá thấp nhất", "Giá cao nhất"]}
                format={(price, end) =>
                  end === 1 && price >= PRICE_SLIDER_MAX
                    ? `${formatCompactVnd(price)} trở lên`
                    : formatCompactVnd(price)
                }
                onCommit={(range) => onChange({ price: priceFromSlider(range) })}
              />
              <ChipGroup label="Giá vé">
                {(Object.keys(PRICE_BANDS) as PriceBand[]).map((band) => (
                  <Chip
                    key={band}
                    on={filters.price === band}
                    onClick={() => onChange({ price: filters.price === band ? null : band })}
                  >
                    {PRICE_BANDS[band].label}
                  </Chip>
                ))}
              </ChipGroup>
            </div>
          ) : null}
          {open === "status" ? (
            <ChipGroup label="Tình trạng">
              {(Object.keys(SALE_STATUS_OPTIONS) as SaleStatus[]).map((status) => (
                <Chip
                  key={status}
                  on={filters.status === status}
                  onClick={() => onChange({ status: filters.status === status ? null : status })}
                >
                  {SALE_STATUS_OPTIONS[status]}
                </Chip>
              ))}
            </ChipGroup>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

function DatePanel({ filters, onChange }: Pick<FilterBarProps, "filters" | "onChange">) {
  const fromId = useId();
  const toId = useId();
  const pickPreset = (preset: DatePreset) => {
    if (filters.date === preset) {
      onChange({ date: null, from: null, to: null });
    } else {
      onChange({ date: preset, from: null, to: null });
    }
  };
  return (
    <div className="flex flex-col gap-5">
      <ChipGroup label="Ngày">
        {DATE_PRESETS.map((preset) => (
          <Chip key={preset} on={filters.date === preset} onClick={() => pickPreset(preset)}>
            {DATE_LABELS[preset]}
          </Chip>
        ))}
      </ChipGroup>
      {filters.date === "range" ? (
        <div className="flex flex-wrap gap-4">
          <label htmlFor={fromId} className="flex flex-col gap-2 text-[0.9375rem] font-semibold">
            Từ ngày
            <input
              id={fromId}
              type="date"
              value={filters.from ?? ""}
              max={filters.to ?? undefined}
              onChange={(e) => onChange({ from: e.target.value || null })}
              className="h-12 rounded-[0.875rem] border-0 border-b-4 border-input bg-field px-4 text-base text-foreground outline-none focus-visible:border-link"
            />
          </label>
          <label htmlFor={toId} className="flex flex-col gap-2 text-[0.9375rem] font-semibold">
            Đến ngày
            <input
              id={toId}
              type="date"
              value={filters.to ?? ""}
              min={filters.from ?? undefined}
              onChange={(e) => onChange({ to: e.target.value || null })}
              className="h-12 rounded-[0.875rem] border-0 border-b-4 border-input bg-field px-4 text-base text-foreground outline-none focus-visible:border-link"
            />
          </label>
        </div>
      ) : null}
    </div>
  );
}

const REGIONS: Region[] = ["Bắc", "Trung", "Nam"];

/** 34 tỉnh, thành phố chia theo miền, có ô gõ để lọc nhanh (gõ không dấu cũng được). */
function ProvincePanel({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (province: string | null) => void;
}) {
  const [text, setText] = useState("");
  const needle = normalize(text).trim();
  const shown = PROVINCES.filter(
    (province) => !needle || province.aliases.some((alias) => alias.includes(needle)),
  );
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <label className="relative w-full max-w-[22.5rem]">
          <span className="sr-only">Tìm tỉnh, thành phố</span>
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <input
            type="search"
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder="Gõ tên tỉnh, thành phố cũ hoặc mới"
            className="h-11 w-full rounded-full border-2 border-foreground/15 bg-field pr-4 pl-10 text-base outline-none transition-colors hover:border-emphasis focus-visible:border-emphasis focus-visible:ring-4 focus-visible:ring-ring/40"
          />
        </label>
        <Chip on={value === null} onClick={() => onChange(null)}>
          Toàn quốc
        </Chip>
      </div>
      {shown.length === 0 ? (
        <p className="m-0 text-muted-foreground">Không có tỉnh, thành phố nào khớp “{text}”.</p>
      ) : null}
      {REGIONS.map((region) => {
        const items = shown.filter((province) => province.region === region);
        if (items.length === 0) return null;
        return (
          <div key={region} className="flex flex-col gap-2.5">
            <b className="text-sm tracking-[0.08em] text-muted-foreground uppercase">
              Miền {region}
            </b>
            <ChipGroup label={`Miền ${region}`}>
              {items.map((province) => (
                <Chip
                  key={province.slug}
                  size="sm"
                  on={value === province.slug}
                  onClick={() => onChange(value === province.slug ? null : province.slug)}
                >
                  {province.name}
                </Chip>
              ))}
            </ChipGroup>
          </div>
        );
      })}
      <p className="m-0 text-sm text-muted-foreground">
        Theo 34 tỉnh, thành phố từ 01.07.2025. Địa chỉ ghi tên tỉnh cũ (Bình Dương, Vũng Tàu, Nam
        Định…) được tính vào tỉnh mới.
      </p>
    </div>
  );
}

function ChipGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2.5">
      {children}
    </div>
  );
}

function Chip({
  on,
  onClick,
  size = "md",
  children,
}: {
  on: boolean;
  onClick: () => void;
  size?: "sm" | "md";
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "min-h-11 cursor-pointer rounded-[0.875rem] px-4 py-2 text-left font-extrabold outline-none transition-[transform,background-color,border-color] hover:scale-105 focus-visible:ring-4 focus-visible:ring-ring motion-reduce:transition-none",
        size === "md" ? "text-lg" : "min-h-10 rounded-full text-[0.9375rem]",
        on
          ? "bg-primary text-primary-foreground"
          : "border-2 border-foreground/70 bg-transparent hover:border-emphasis hover:bg-accent hover:text-accent-foreground",
      )}
    >
      {children}
    </button>
  );
}
