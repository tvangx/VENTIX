import { useState } from "react";
import { Link } from "react-router-dom";
import { CalendarPlus } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Badge, Panel } from "@/components/ui/panel";
import { formatCompactVnd, formatDate, formatDateTime, formatVnd } from "@/lib/catalog/format";
import { useNow } from "@/lib/catalog/queries";
import type { OrgEvent } from "@/lib/organizer/api";
import { grossOf, useDailySales, useRecentOrders, useRevenueOverview } from "@/lib/organizer/stats";
import { cn } from "@/lib/utils";
import { QueryState } from "../admin/admin-layout";

// Doanh thu của ban tổ chức: tổng mọi sự kiện đã công khai, từng sự kiện, theo ngày và đơn gần đây.
// Số liệu từ finance (chỉ đơn đã thanh toán). Finance chưa có API tổng theo ban tổ chức nên phần tổng
// gom số liệu của từng sự kiện.

const DAYS = 30;
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

/** Ngày (YYYY-MM-DD) theo giờ Việt Nam của mốc thời gian. */
function vnDate(ms: number): string {
  return new Date(ms + VN_OFFSET_MS).toISOString().slice(0, 10);
}

/** "2026-12-05" → "05/12". */
function dayLabel(date: string): string {
  return `${date.slice(8, 10)}/${date.slice(5, 7)}`;
}

/** Mốc trục y tròn số: 0, ¼, ½, ¾ và đỉnh làm tròn lên. */
function niceMax(value: number): number {
  if (value <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].find((s) => s * magnitude >= value) ?? 10;
  return step * magnitude;
}

export function RevenueOverview({
  organizerId,
  events,
}: {
  organizerId: string;
  events: readonly OrgEvent[];
}) {
  const overview = useRevenueOverview(
    organizerId,
    events.map((event) => event.id),
  );
  const rows = overview.rows.map((row) => ({
    id: row.event_id,
    title: events.find((event) => event.id === row.event_id)?.title ?? row.title,
    ticket: grossOf(row.revenue, "TICKET"),
    merch: grossOf(row.revenue, "MERCH"),
    sold: row.sales.reduce((sum, sale) => sum + sale.sold, 0),
  }));
  const total = rows.reduce((sum, row) => sum + row.ticket + row.merch, 0);
  const ticket = rows.reduce((sum, row) => sum + row.ticket, 0);
  const merch = rows.reduce((sum, row) => sum + row.merch, 0);
  const sold = rows.reduce((sum, row) => sum + row.sold, 0);
  const ranked = [...rows].sort((a, b) => b.ticket + b.merch - (a.ticket + a.merch));
  const top = Math.max(1, ...ranked.map((row) => row.ticket + row.merch));

  return (
    <section aria-labelledby="revenue-title" className="flex flex-col gap-6">
      <div className="flex flex-col gap-2 border-b border-foreground/10 pb-5">
        <h1
          id="revenue-title"
          className="m-0 text-[2.5rem] leading-[0.95] font-extrabold tracking-[-0.05em] md:text-[2.5rem]"
        >
          Doanh <span className="font-serif font-medium text-emphasis italic">thu</span>
        </h1>
        <p className="m-0 text-muted-foreground">
          Tiền từ các đơn đã thanh toán của mọi sự kiện đã công khai, cập nhật mỗi 30 giây.
        </p>
      </div>

      {overview.failed ? <Alert>Lỗi: chưa tải được doanh thu.</Alert> : null}

      <ul
        aria-label="Tổng doanh thu"
        className="m-0 grid list-none gap-4 p-0 sm:grid-cols-2 xl:grid-cols-4"
      >
        <Tile label="Tổng doanh thu" value={formatVnd(total)} hero loading={overview.pending} />
        <Tile label="Từ vé" value={formatVnd(ticket)} loading={overview.pending} />
        <Tile label="Từ merch" value={formatVnd(merch)} loading={overview.pending} />
        <Tile
          label="Vé đã bán"
          value={sold.toLocaleString("vi-VN")}
          note={`${events.length} sự kiện đã công khai`}
          loading={overview.pending}
        />
      </ul>

      {events.length === 0 ? (
        <Panel title="Chưa có doanh thu">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="m-0 text-muted-foreground">
              Doanh thu sẽ hiện ở đây khi sự kiện được Admin duyệt, công khai và có đơn thanh toán.
            </p>
            <Button asChild>
              <Link to="/organizer/events/new">
                <CalendarPlus aria-hidden="true" />
                Tạo sự kiện
              </Link>
            </Button>
          </div>
        </Panel>
      ) : (
        <Panel title="Doanh thu theo sự kiện" description="Cao nhất trước. Bấm để xem chi tiết.">
          <ul aria-label="Doanh thu theo sự kiện" className="m-0 flex list-none flex-col gap-1 p-0">
            {ranked.map((row) => (
              <li key={row.id}>
                <Link
                  to={`?event=${row.id}`}
                  className="flex flex-col gap-1.5 rounded-[0.75rem] px-3 py-3 text-foreground no-underline outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/60"
                >
                  <span className="flex flex-wrap justify-between gap-x-4">
                    <b className="min-w-0 break-words">{row.title}</b>
                    <b className="tabular-nums">{formatVnd(row.ticket + row.merch)}</b>
                  </span>
                  <span aria-hidden="true" className="h-2.5 overflow-hidden rounded-full bg-muted">
                    <span
                      className="block h-full rounded-full bg-chart-1"
                      style={{ width: `${((row.ticket + row.merch) / top) * 100}%` }}
                    />
                  </span>
                  <span className="text-sm text-muted-foreground">
                    {row.sold.toLocaleString("vi-VN")} vé · vé {formatVnd(row.ticket)} · merch{" "}
                    {formatVnd(row.merch)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </section>
  );
}

function Tile({
  label,
  value,
  note,
  hero = false,
  loading,
}: {
  label: string;
  value: string;
  note?: string;
  hero?: boolean;
  loading: boolean;
}) {
  return (
    <li
      className={cn(
        "lift row-span-3 grid grid-rows-subgrid gap-y-1.5 rounded-[1.25rem] p-5",
        hero
          ? "bg-[#11804a] text-white"
          : "border border-foreground/10 bg-card text-card-foreground",
      )}
    >
      <span className="text-sm font-semibold opacity-85">{label}</span>
      <b
        className={cn(
          "text-[1.75rem] leading-none font-extrabold tracking-[-0.04em] tabular-nums md:text-[2.125rem]",
          loading && "opacity-40",
        )}
      >
        {loading ? "…" : value}
      </b>
      {/* Luôn có ô ghi chú để các thẻ cùng hàng thẳng hàng nhau qua subgrid. */}
      <span className="text-sm opacity-75">{note}</span>
    </li>
  );
}

/** Cột doanh thu theo ngày trong 30 ngày gần nhất của một sự kiện, có chú thích khi rê chuột. */
export function DailyRevenue({ organizerId, eventId }: { organizerId: string; eventId: string }) {
  const daily = useDailySales(organizerId, eventId);
  const now = useNow(60_000);
  return (
    <Panel
      title="Doanh thu theo ngày"
      description={`${DAYS} ngày gần nhất, giờ Việt Nam, không tính đơn đã hoàn tiền.`}
    >
      <QueryState query={daily}>
        {({ days }) => {
          const byDate = new Map(days.map((day) => [day.date, day]));
          const series = Array.from({ length: DAYS }, (_, i) => {
            const date = vnDate(now - (DAYS - 1 - i) * 86_400_000);
            const row = byDate.get(date);
            return { date, revenue: Number(row?.revenue_vnd ?? 0), sold: row?.sold ?? 0 };
          });
          return <DailyChart series={series} />;
        }}
      </QueryState>
    </Panel>
  );
}

function DailyChart({ series }: { series: { date: string; revenue: number; sold: number }[] }) {
  const [active, setActive] = useState<number | null>(null);
  const max = niceMax(Math.max(0, ...series.map((point) => point.revenue)));
  const ticks = [max, (max * 3) / 4, max / 2, max / 4, 0];
  const total = series.reduce((sum, point) => sum + point.revenue, 0);
  const shown = active === null ? null : series[active];

  return (
    <div className="flex flex-col gap-4">
      <p className="m-0 text-[0.9375rem]">
        Tổng {DAYS} ngày: <b className="tabular-nums">{formatVnd(total)}</b>
      </p>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3">
        <div
          aria-hidden="true"
          className="flex h-52 flex-col justify-between text-right text-xs text-muted-foreground tabular-nums"
        >
          {ticks.map((tick) => (
            <span key={tick} className="-translate-y-1/2 first:translate-y-0 last:translate-y-0">
              {formatCompactVnd(tick)}
            </span>
          ))}
        </div>
        <div className="relative h-52">
          {ticks.map((tick) => (
            <span
              key={tick}
              aria-hidden="true"
              className="absolute inset-x-0 h-px bg-foreground/10"
              style={{ bottom: `${(tick / max) * 100}%` }}
            />
          ))}
          <ul
            aria-label="Doanh thu từng ngày"
            className="absolute inset-0 m-0 flex list-none items-end gap-[2px] p-0"
            onPointerLeave={() => setActive(null)}
          >
            {series.map((point, i) => (
              <li key={point.date} className="flex h-full min-w-0 flex-1 items-end justify-center">
                <button
                  type="button"
                  aria-label={`${formatDate(`${point.date}T12:00:00+07:00`)}: ${formatVnd(point.revenue)}, ${point.sold} vé`}
                  onPointerEnter={() => setActive(i)}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive(null)}
                  className="flex h-full w-full max-w-6 cursor-default items-end rounded-t-[0.25rem] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/60"
                >
                  <span
                    className={cn(
                      "block w-full rounded-t-[0.25rem] bg-chart-1 transition-opacity",
                      active !== null && active !== i && "opacity-45",
                    )}
                    style={{
                      height: point.revenue > 0 ? `max(2px, ${(point.revenue / max) * 100}%)` : 0,
                    }}
                  />
                </button>
              </li>
            ))}
          </ul>
          {shown && active !== null ? (
            <div
              role="status"
              className="pointer-events-none absolute -top-2 z-10 flex -translate-x-1/2 -translate-y-full flex-col rounded-[0.75rem] border border-foreground/10 bg-card px-3 py-2 text-sm whitespace-nowrap text-card-foreground shadow-[0_12px_30px_-14px_rgb(0_0_0/0.45)]"
              style={{
                left: `clamp(4rem, ${((active + 0.5) / series.length) * 100}%, calc(100% - 4rem))`,
              }}
            >
              <b>{dayLabel(shown.date)}</b>
              <span className="tabular-nums">{formatVnd(shown.revenue)}</span>
              <span className="text-muted-foreground">{shown.sold.toLocaleString("vi-VN")} vé</span>
            </div>
          ) : null}
        </div>
        <span />
        <div
          aria-hidden="true"
          className="mt-2 flex justify-between text-xs text-muted-foreground tabular-nums"
        >
          <span>{dayLabel(series[0]?.date ?? "")}</span>
          <span>{dayLabel(series[Math.floor(series.length / 2)]?.date ?? "")}</span>
          <span>{dayLabel(series[series.length - 1]?.date ?? "")}</span>
        </div>
      </div>
      <details className="text-sm">
        <summary className="w-fit cursor-pointer rounded-sm font-bold text-link outline-none focus-visible:ring-[3px] focus-visible:ring-ring/60">
          Xem bảng số liệu
        </summary>
        <table className="mt-3 w-full max-w-md border-collapse tabular-nums [&_td]:px-3 [&_th]:px-3 [&_td:first-child]:pl-0 [&_th:first-child]:pl-0 [&_td:last-child]:pr-0 [&_th:last-child]:pr-0">
          <thead>
            <tr className="text-left text-muted-foreground">
              <th className="py-1 font-semibold">Ngày</th>
              <th className="py-1 text-right font-semibold">Vé</th>
              <th className="py-1 text-right font-semibold">Doanh thu</th>
            </tr>
          </thead>
          <tbody>
            {series
              .filter((point) => point.revenue > 0 || point.sold > 0)
              .map((point) => (
                <tr key={point.date} className="border-t border-foreground/10">
                  <td className="py-1">{dayLabel(point.date)}</td>
                  <td className="py-1 text-right">{point.sold.toLocaleString("vi-VN")}</td>
                  <td className="py-1 text-right">{formatVnd(point.revenue)}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

const ITEM_LABELS: Record<string, string> = {
  TICKET_SEAT: "vé ngồi",
  TICKET_GA: "vé đứng",
  MERCH: "merch",
};

/** Đơn đã thanh toán gần nhất của sự kiện (không hiện người mua). */
export function RecentOrders({
  organizerId,
  eventId,
  limit = 10,
}: {
  organizerId: string;
  eventId: string;
  limit?: number;
}) {
  const orders = useRecentOrders(organizerId, eventId, limit);
  return (
    <Panel title="Đơn gần đây" description={`${limit} đơn đã thanh toán mới nhất.`}>
      <QueryState query={orders}>
        {({ orders: rows }) =>
          rows.length === 0 ? (
            <p className="m-0 text-muted-foreground">Chưa có đơn nào được thanh toán.</p>
          ) : (
            <ul
              aria-label="Đơn gần đây"
              className="m-0 flex list-none flex-col divide-y divide-foreground/10 overflow-hidden rounded-[0.875rem] border border-foreground/12 p-0"
            >
              {rows.map((order) => {
                const counts = new Map<string, number>();
                for (const item of order.items) {
                  const label = ITEM_LABELS[item.item_type] ?? item.item_type;
                  counts.set(label, (counts.get(label) ?? 0) + item.quantity);
                }
                return (
                  <li
                    key={order.order_id}
                    className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3"
                  >
                    <span className="flex flex-col">
                      <span className="text-sm text-muted-foreground">
                        {formatDateTime(order.created_at)}
                      </span>
                      <span>
                        {[...counts].map(([label, count]) => `${count} ${label}`).join(" · ")}
                      </span>
                    </span>
                    <span className="flex items-center gap-2">
                      {order.refunded ? <Badge tone="muted">Đã hoàn tiền</Badge> : null}
                      <b
                        className={cn("tabular-nums", order.refunded && "line-through opacity-60")}
                      >
                        {formatVnd(Number(order.total_vnd))}
                      </b>
                    </span>
                  </li>
                );
              })}
            </ul>
          )
        }
      </QueryState>
    </Panel>
  );
}
