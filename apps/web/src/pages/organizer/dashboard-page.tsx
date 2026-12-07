import { Alert } from "@/components/ui/alert";
import { Badge, Panel } from "@/components/ui/panel";
import { skuName, useMerch } from "@/lib/booking/merch";
import { formatVnd } from "@/lib/catalog/format";
import {
  ON_SALE,
  STATS_INTERVAL_MS,
  useCheckInStats,
  useSalesStats,
  useTicketClasses,
} from "@/lib/organizer/stats";
import { QueryState } from "../admin/admin-layout";
import { EventScope } from "./event-scope";
import { useOrganizer } from "./organizer-context";
import { DailyRevenue, RecentOrders } from "./revenue";

/** Số liệu bán hàng trực tiếp của một sự kiện (V-105 `Dashboard-D`/`Dashboard-M`). Doanh thu tổng ở trang Doanh thu. */
export function OrganizerDashboardPage() {
  const { organizerId } = useOrganizer();
  return (
    <EventScope
      accepts={(event) => ON_SALE.includes(event.status)}
      empty="Chưa có sự kiện nào được công khai."
    >
      {(event) => (
        <>
          <Sales organizerId={organizerId} eventId={event.id} />
          <CheckIn organizerId={organizerId} eventId={event.id} />
          <DailyRevenue organizerId={organizerId} eventId={event.id} />
          <RecentOrders organizerId={organizerId} eventId={event.id} limit={20} />
          <MerchStock eventId={event.id} />
        </>
      )}
    </EventScope>
  );
}

function Sales({ organizerId, eventId }: { organizerId: string; eventId: string }) {
  const stats = useSalesStats(organizerId, eventId);
  const classes = useTicketClasses(organizerId, eventId);
  const updatedAt = new Date(stats.dataUpdatedAt).toLocaleTimeString("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
  });

  return (
    <QueryState query={stats}>
      {({ sales, revenue }) => {
        const gross = (category: string) =>
          Number(revenue.find((r) => r.category === category)?.gross_vnd ?? 0);
        const sold = sales.reduce((sum, row) => sum + row.sold, 0);
        return (
          <>
            {stats.isError ? (
              <Alert tone="warning">{`Lỗi: mất kết nối, số liệu lúc ${updatedAt}`}</Alert>
            ) : (
              <p className="m-0 inline-flex items-center gap-2 font-bold">
                <span aria-hidden="true" className="relative flex size-2.5">
                  <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary opacity-75" />
                  <span className="relative inline-flex size-2.5 rounded-full bg-primary" />
                </span>
                {`Trực tiếp · ${updatedAt}`}
              </p>
            )}
            <div className="grid gap-5 md:grid-cols-[2fr_1fr]">
              <div className="lift flex flex-col gap-2 rounded-[1.25rem] bg-[#11804a] p-6 text-white">
                <span className="font-semibold">Doanh thu đã thanh toán</span>
                <b className="text-[2.5rem] leading-none font-extrabold tracking-[-0.05em] md:text-[3.75rem]">
                  {formatVnd(gross("TICKET") + gross("MERCH"))}
                </b>
                <span>
                  vé {formatVnd(gross("TICKET"))} · merch {formatVnd(gross("MERCH"))}
                </span>
              </div>
              <div className="lift flex flex-col gap-2 rounded-[1.25rem] bg-[#a7e8c5] p-6 text-[#1c1c20]">
                <span className="font-semibold">Vé đã bán</span>
                <b className="text-[2.5rem] leading-none font-extrabold md:text-5xl">
                  {sold.toLocaleString("vi-VN")}
                </b>
              </div>
            </div>
            <Panel title="Vé theo hạng" description="Số vé đã bán trên tổng số vé của từng hạng.">
              <QueryState query={classes}>
                {(rows) => (
                  <ul aria-label="Vé theo hạng" className="m-0 flex list-none flex-col gap-1 p-0">
                    {[...rows]
                      .sort((a, b) => b.price_vnd - a.price_vnd)
                      .map((c) => {
                        const count = sales.find((s) => s.ticket_class_id === c.id)?.sold ?? 0;
                        return (
                          <li
                            key={c.id}
                            className="flex flex-col gap-1.5 rounded-[0.75rem] px-3 py-3 transition-colors hover:bg-accent"
                          >
                            <span className="flex flex-wrap justify-between gap-x-4">
                              <span>
                                <b>{c.name}</b> · {formatVnd(c.price_vnd)}
                              </span>
                              <b>
                                {count.toLocaleString("vi-VN")} /{" "}
                                {c.capacity.toLocaleString("vi-VN")}
                              </b>
                            </span>
                            <span
                              aria-hidden="true"
                              className="h-3 overflow-hidden rounded-full bg-muted"
                            >
                              <span
                                className="block h-full rounded-full bg-emphasis transition-[width] duration-700"
                                style={{ width: `${(count / c.capacity) * 100}%` }}
                              />
                            </span>
                          </li>
                        );
                      })}
                  </ul>
                )}
              </QueryState>
            </Panel>
          </>
        );
      }}
    </QueryState>
  );
}

function MerchStock({ eventId }: { eventId: string }) {
  const merch = useMerch(eventId, true, STATS_INTERVAL_MS);
  return (
    <Panel title="Merch còn lại" description="Tồn kho theo từng mẫu, cập nhật trực tiếp.">
      <QueryState query={merch}>
        {(products) =>
          products.length === 0 ? (
            <p className="m-0">Sự kiện này không bán merch.</p>
          ) : (
            <ul
              aria-label="Merch còn lại"
              className="m-0 flex list-none flex-col divide-y divide-foreground/10 overflow-hidden rounded-[0.875rem] border border-foreground/12 p-0"
            >
              {products.flatMap((product) =>
                product.skus.map((sku) => (
                  <li
                    key={sku.id}
                    className="flex items-center justify-between gap-4 px-4 py-3 transition-colors hover:bg-accent"
                  >
                    <span>{skuName(product, sku)}</span>
                    {sku.available > 0 ? (
                      <b className="shrink-0 tabular-nums">
                        {sku.available.toLocaleString("vi-VN")}
                      </b>
                    ) : (
                      <Badge tone="muted">Hết hàng</Badge>
                    )}
                  </li>
                )),
              )}
            </ul>
          )
        }
      </QueryState>
    </Panel>
  );
}

/** Tiến độ soát vé: số vé đã check-in trên số vé còn hiệu lực. */
function CheckIn({ organizerId, eventId }: { organizerId: string; eventId: string }) {
  const stats = useCheckInStats(organizerId, eventId);
  return (
    <Panel title="Check-in" description="Vé đã soát trên số vé còn hiệu lực, cập nhật mỗi 30 giây.">
      <QueryState query={stats}>
        {({ checked_in: done, total }) => {
          const percent = total > 0 ? Math.round((done / total) * 100) : 0;
          return (
            <div className="flex flex-col gap-2">
              <p className="m-0 text-[0.9375rem]">
                <b className="text-3xl font-extrabold tabular-nums">
                  {done.toLocaleString("vi-VN")}
                </b>{" "}
                / {total.toLocaleString("vi-VN")} vé · {percent}%
              </p>
              <span
                role="img"
                aria-label={`Đã check-in ${percent}%`}
                className="h-3 overflow-hidden rounded-full bg-muted"
              >
                <span
                  className="block h-full rounded-full bg-chart-1 transition-[width] duration-700"
                  style={{ width: `${percent}%` }}
                />
              </span>
            </div>
          );
        }}
      </QueryState>
    </Panel>
  );
}
