import { Alert } from "@/components/ui/alert";
import { Badge, Panel } from "@/components/ui/panel";
import { skuName, useMerch } from "@/lib/booking/merch";
import { formatVnd } from "@/lib/catalog/format";
import type { OrgEvent } from "@/lib/organizer/api";
import { STATS_INTERVAL_MS, useSalesStats, useTicketClasses } from "@/lib/organizer/stats";
import { QueryState } from "../admin/admin-layout";
import { EventScope } from "./event-scope";
import { useOrganizer } from "./organizer-context";

const ON_SALE: OrgEvent["status"][] = ["PUBLISHED", "ENDED", "CANCELLED"];

/** Số liệu bán hàng của một sự kiện (V-105 `Dashboard-D`/`Dashboard-M`). */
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
              <div className="lift flex flex-col gap-2 rounded-[20px] bg-[#11804a] p-6 text-white">
                <span className="font-semibold">Doanh thu đã thanh toán</span>
                <b className="text-[40px] leading-none font-extrabold tracking-[-0.05em] md:text-[60px]">
                  {formatVnd(gross("TICKET") + gross("MERCH"))}
                </b>
                <span>
                  vé {formatVnd(gross("TICKET"))} · merch {formatVnd(gross("MERCH"))}
                </span>
              </div>
              <div className="lift flex flex-col gap-2 rounded-[20px] bg-[#a7e8c5] p-6 text-[#1c1c20]">
                <span className="font-semibold">Vé đã bán</span>
                <b className="text-[40px] leading-none font-extrabold md:text-5xl">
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
                            className="flex flex-col gap-1.5 rounded-[12px] px-3 py-3 transition-colors hover:bg-accent"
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
              className="m-0 flex list-none flex-col divide-y divide-foreground/10 overflow-hidden rounded-[14px] border border-foreground/12 p-0"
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
