import { useState } from "react";
import { Link } from "react-router-dom";
import { CalendarPlus } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Badge, Panel } from "@/components/ui/panel";
import { PagedList } from "@/components/ui/paged-list";
import { formatCompactVnd, formatDateTime, formatVnd } from "@/lib/catalog/format";
import { useNow } from "@/lib/catalog/queries";
import type { OrgEvent } from "@/lib/organizer/api";
import {
  buildBuckets,
  inPeriod,
  periodLabel,
  sumPeriod,
  vnDate,
  type Bucket,
  type Period,
} from "@/lib/organizer/period";
import {
  grossOf,
  useDailyOverview,
  useDailySales,
  useRecentOrders,
  useRevenueOverview,
} from "@/lib/organizer/stats";
import { cn } from "@/lib/utils";
import { QueryState } from "../admin/admin-layout";
import { PeriodFilter } from "./period-filter";

// Doanh thu của ban tổ chức: tổng mọi sự kiện đã công khai, từng sự kiện, theo ngày và đơn gần đây.
// Số liệu từ finance (chỉ đơn đã thanh toán). Finance chưa có API tổng theo ban tổ chức nên phần tổng
// gom số liệu của từng sự kiện.

/** Không lọc theo kỳ thì biểu đồ hiện chừng này ngày gần nhất. */
const DAYS = 30;
const RECENT_ORDERS = 100;
/** Trần `limit` của finance. */
const MAX_ORDERS = 200;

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
  period,
  onPeriod,
}: {
  organizerId: string;
  events: readonly OrgEvent[];
  period: Period | null;
  onPeriod: (period: Period | null) => void;
}) {
  const now = useNow(60_000);
  const ids = events.map((event) => event.id);
  // `/stats` không có mốc thời gian, nên lọc theo kỳ phải dùng số liệu từng ngày (chỉ có tiền vé).
  const allTime = useRevenueOverview(organizerId, period ? [] : ids);
  const daily = useDailyOverview(organizerId, period ? ids : []);
  const overview = period ? daily : allTime;
  const titleOf = (id: string) => events.find((event) => event.id === id)?.title;
  const rows = period
    ? daily.rows.map((row) => {
        const { revenue, sold } = sumPeriod(row.days, period);
        return {
          id: row.event_id,
          title: titleOf(row.event_id) ?? "",
          ticket: revenue,
          merch: 0,
          sold,
        };
      })
    : allTime.rows.map((row) => ({
        id: row.event_id,
        title: titleOf(row.event_id) ?? row.title,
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
        {events.length > 0 ? (
          <div className="mt-2 flex flex-col gap-2">
            <PeriodFilter value={period} today={vnDate(now)} onChange={onPeriod} />
            {period ? (
              <p className="m-0 text-sm text-muted-foreground">
                Lọc theo thời gian chỉ có doanh thu vé, không tính đơn đã hoàn tiền; merch chưa có
                số liệu theo ngày.
              </p>
            ) : null}
          </div>
        ) : null}
      </div>

      {overview.failed ? <Alert>Lỗi: chưa tải được doanh thu.</Alert> : null}

      <ul
        aria-label="Tổng doanh thu"
        className="m-0 grid list-none gap-4 p-0 sm:grid-cols-2 xl:grid-cols-4"
      >
        <Tile
          label={period ? `Doanh thu vé ${periodLabel(period)}` : "Tổng doanh thu"}
          value={formatVnd(total)}
          hero
          loading={overview.pending}
        />
        {period ? null : (
          <>
            <Tile label="Từ vé" value={formatVnd(ticket)} loading={overview.pending} />
            <Tile label="Từ merch" value={formatVnd(merch)} loading={overview.pending} />
          </>
        )}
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
        <Panel
          title="Doanh thu theo sự kiện"
          description={`${period ? `Doanh thu vé ${periodLabel(period)}. ` : ""}Cao nhất trước. Bấm để xem chi tiết.`}
        >
          <PagedList items={ranked} label="doanh thu theo sự kiện">
            {(visible) => (
              <ul
                aria-label="Doanh thu theo sự kiện"
                className="m-0 flex list-none flex-col gap-1 p-0"
              >
                {visible.map((row) => (
                  <li key={row.id}>
                    <Link
                      to={`?event=${row.id}`}
                      className="flex flex-col gap-1.5 rounded-[0.75rem] px-3 py-3 text-foreground no-underline outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/60"
                    >
                      <span className="flex flex-wrap justify-between gap-x-4">
                        <b className="min-w-0 break-words">{row.title}</b>
                        <b className="tabular-nums">{formatVnd(row.ticket + row.merch)}</b>
                      </span>
                      <span
                        aria-hidden="true"
                        className="h-2.5 overflow-hidden rounded-full bg-muted"
                      >
                        <span
                          className="block h-full rounded-full bg-chart-1"
                          style={{ width: `${((row.ticket + row.merch) / top) * 100}%` }}
                        />
                      </span>
                      <span className="text-sm text-muted-foreground">
                        {row.sold.toLocaleString("vi-VN")} vé
                        {period
                          ? null
                          : ` · vé ${formatVnd(row.ticket)} · merch ${formatVnd(row.merch)}`}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </PagedList>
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

/**
 * Doanh thu vé theo ngày của một sự kiện: 30 ngày gần nhất, hoặc các ngày trong kỳ đang lọc (xem cả năm
 * thì gộp theo tháng). Có chú thích khi rê chuột.
 */
export function DailyRevenue({
  organizerId,
  eventId,
  period = null,
}: {
  organizerId: string;
  eventId: string;
  period?: Period | null;
}) {
  const daily = useDailySales(organizerId, eventId);
  const now = useNow(60_000);
  const byMonth = period?.unit === "year";
  const range = period ? periodLabel(period) : `${DAYS} ngày`;
  return (
    <Panel
      title={byMonth ? "Doanh thu theo tháng" : "Doanh thu theo ngày"}
      description={
        period
          ? `Doanh thu vé ${range}, giờ Việt Nam, không tính đơn đã hoàn tiền.`
          : `${DAYS} ngày gần nhất, giờ Việt Nam, không tính đơn đã hoàn tiền.`
      }
    >
      <QueryState query={daily}>
        {({ days }) => (
          // Đổi kỳ thì số cột đổi: dựng lại để bỏ cột đang được chỉ.
          <DailyChart
            key={range}
            series={buildBuckets(days, period, now, DAYS)}
            range={range}
            unit={byMonth ? "Tháng" : "Ngày"}
          />
        )}
      </QueryState>
    </Panel>
  );
}

function DailyChart({
  series,
  range,
  unit,
}: {
  series: Bucket[];
  range: string;
  unit: "Ngày" | "Tháng";
}) {
  const [active, setActive] = useState<number | null>(null);
  const max = niceMax(Math.max(0, ...series.map((point) => point.revenue)));
  const ticks = [max, (max * 3) / 4, max / 2, max / 4, 0];
  const total = series.reduce((sum, point) => sum + point.revenue, 0);
  const sold = series.reduce((sum, point) => sum + point.sold, 0);
  const shown = active === null ? null : series[active];
  const summary = (
    <p className="m-0 text-[0.9375rem]">
      Tổng {range}: <b className="tabular-nums">{formatVnd(total)}</b> ·{" "}
      {sold.toLocaleString("vi-VN")} vé
    </p>
  );
  // Một ngày thì chỉ có một cột, kỳ không bán được vé thì không có cột nào: con số đã nói đủ.
  if (series.length <= 1 || (total === 0 && sold === 0)) return summary;

  return (
    <div className="flex flex-col gap-4">
      {summary}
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
            aria-label={`Doanh thu từng ${unit.toLowerCase()}`}
            className={cn(
              "absolute inset-0 m-0 flex list-none items-end p-0",
              series.length > 31 ? "gap-px" : "gap-[2px]",
            )}
            onPointerLeave={() => setActive(null)}
          >
            {series.map((point, i) => (
              <li key={point.key} className="flex h-full min-w-0 flex-1 items-end justify-center">
                <button
                  type="button"
                  aria-label={`${unit} ${point.label}: ${formatVnd(point.revenue)}, ${point.sold} vé`}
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
              <b>{shown.label}</b>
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
          <span>{series[0]?.label}</span>
          <span>{series[Math.floor(series.length / 2)]?.label}</span>
          <span>{series[series.length - 1]?.label}</span>
        </div>
      </div>
      <details className="text-sm">
        <summary className="w-fit cursor-pointer rounded-sm font-bold text-link outline-none focus-visible:ring-[3px] focus-visible:ring-ring/60">
          Xem bảng số liệu
        </summary>
        <table className="mt-3 w-full max-w-md border-collapse tabular-nums [&_td]:px-3 [&_th]:px-3 [&_td:first-child]:pl-0 [&_th:first-child]:pl-0 [&_td:last-child]:pr-0 [&_th:last-child]:pr-0">
          <thead>
            <tr className="text-left text-muted-foreground">
              <th className="py-1 font-semibold">{unit}</th>
              <th className="py-1 text-right font-semibold">Vé</th>
              <th className="py-1 text-right font-semibold">Doanh thu</th>
            </tr>
          </thead>
          <tbody>
            {series
              .filter((point) => point.revenue > 0 || point.sold > 0)
              .map((point) => (
                <tr key={point.key} className="border-t border-foreground/10">
                  <td className="py-1">{point.label}</td>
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

/** Đơn đã thanh toán gần nhất của sự kiện (không hiện người mua), lọc được theo kỳ. */
export function RecentOrders({
  organizerId,
  eventId,
  period = null,
}: {
  organizerId: string;
  eventId: string;
  period?: Period | null;
}) {
  // Finance chỉ trả N đơn mới nhất, không lọc theo ngày: lấy tối đa rồi lọc ở đây và báo khi có thể thiếu.
  const limit = period ? MAX_ORDERS : RECENT_ORDERS;
  const orders = useRecentOrders(organizerId, eventId, limit);
  return (
    <Panel
      title="Đơn gần đây"
      description={
        period
          ? `Đơn đã thanh toán ${periodLabel(period)}, trong ${limit} đơn mới nhất.`
          : `Tối đa ${limit} đơn đã thanh toán mới nhất.`
      }
    >
      <QueryState query={orders}>
        {({ orders }) => {
          const rows = orders.filter((order) =>
            inPeriod(vnDate(Date.parse(order.created_at)), period),
          );
          return rows.length === 0 ? (
            <p className="m-0 text-muted-foreground">
              {period
                ? "Không có đơn nào trong khoảng thời gian này."
                : "Chưa có đơn nào được thanh toán."}
            </p>
          ) : (
            <PagedList items={rows} label="đơn" resetKey={`${eventId}|${period?.value ?? ""}`}>
              {(visible) => (
                <ul
                  aria-label="Đơn gần đây"
                  className="m-0 flex list-none flex-col divide-y divide-foreground/10 overflow-hidden rounded-[0.875rem] border border-foreground/12 p-0"
                >
                  {visible.map((order) => {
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
                            className={cn(
                              "tabular-nums",
                              order.refunded && "line-through opacity-60",
                            )}
                          >
                            {formatVnd(Number(order.total_vnd))}
                          </b>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </PagedList>
          );
        }}
      </QueryState>
    </Panel>
  );
}
