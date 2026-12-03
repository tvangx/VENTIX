import { useSearchParams } from "react-router-dom";
import { skuName, useMerch } from "@/lib/booking/merch";
import { formatDate, formatVnd } from "@/lib/catalog/format";
import { useOrgEvents, type OrgEvent } from "@/lib/organizer/api";
import { STATS_INTERVAL_MS, useSalesStats, useTicketClasses } from "@/lib/organizer/stats";
import { QueryState } from "../admin/admin-layout";
import { useOrganizer } from "./organizer-context";

const ON_SALE: OrgEvent["status"][] = ["PUBLISHED", "ENDED", "CANCELLED"];

/** Số liệu bán hàng của một sự kiện (V-105 `Dashboard-D`/`Dashboard-M`). */
export function OrganizerDashboardPage() {
  const { organizerId } = useOrganizer();
  const [params, setParams] = useSearchParams();
  const query = useOrgEvents(organizerId);

  return (
    <QueryState query={query}>
      {(all) => {
        const events = all
          .filter((e) => ON_SALE.includes(e.status))
          .sort((a, b) => a.start_at.localeCompare(b.start_at));
        // Mặc định: sự kiện sắp diễn ra gần nhất, không có thì sự kiện cuối cùng đã qua.
        const event =
          events.find((e) => e.id === params.get("event")) ??
          events.find(
            (e) => e.status === "PUBLISHED" && Date.parse(e.end_at) > query.dataUpdatedAt,
          ) ??
          events[events.length - 1];
        if (!event) {
          return <p className="m-0 text-lg">Chưa có sự kiện nào được công khai.</p>;
        }
        return (
          <div className="flex max-w-5xl flex-col gap-8">
            <div className="flex flex-col items-start gap-3">
              <h1 className="m-0 text-[40px] leading-[0.95] font-extrabold tracking-[-0.05em] break-words md:text-[56px]">
                {event.title}
              </h1>
              <select
                aria-label="Sự kiện đang theo dõi"
                value={event.id}
                onChange={(e) => setParams({ event: e.target.value })}
                className="h-11 max-w-full rounded-full bg-card px-4 font-bold text-card-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
              >
                {events.map((e) => (
                  <option key={e.id} value={e.id}>
                    {formatDate(e.start_at)} · {e.title}
                  </option>
                ))}
              </select>
            </div>
            <Sales key={event.id} organizerId={organizerId} eventId={event.id} />
            <MerchStock eventId={event.id} />
          </div>
        );
      }}
    </QueryState>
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
            <p className="m-0 font-bold">
              {stats.isError
                ? `Lỗi: mất kết nối, số liệu lúc ${updatedAt}`
                : `Trực tiếp · ${updatedAt}`}
            </p>
            <div className="grid gap-5 md:grid-cols-[2fr_1fr]">
              <div className="flex flex-col gap-2 bg-[#11804a] p-6 text-white">
                <span className="font-semibold">Doanh thu đã thanh toán</span>
                <b className="text-[40px] leading-none font-extrabold tracking-[-0.05em] md:text-[60px]">
                  {formatVnd(gross("TICKET") + gross("MERCH"))}
                </b>
                <span>
                  vé {formatVnd(gross("TICKET"))} · merch {formatVnd(gross("MERCH"))}
                </span>
              </div>
              <div className="flex flex-col gap-2 bg-[#a7e8c5] p-6 text-[#1c1c20]">
                <span className="font-semibold">Vé đã bán</span>
                <b className="text-[40px] leading-none font-extrabold md:text-5xl">
                  {sold.toLocaleString("vi-VN")}
                </b>
              </div>
            </div>
            <section className="flex flex-col gap-4 bg-card p-6 text-card-foreground">
              <h2 className="m-0 text-2xl font-extrabold">Vé theo hạng</h2>
              <QueryState query={classes}>
                {(rows) => (
                  <ul aria-label="Vé theo hạng" className="m-0 flex list-none flex-col gap-4 p-0">
                    {[...rows]
                      .sort((a, b) => b.price_vnd - a.price_vnd)
                      .map((c) => {
                        const count = sales.find((s) => s.ticket_class_id === c.id)?.sold ?? 0;
                        return (
                          <li key={c.id} className="flex flex-col gap-1.5">
                            <span className="flex flex-wrap justify-between gap-x-4">
                              <span>
                                <b>{c.name}</b> · {formatVnd(c.price_vnd)}
                              </span>
                              <b>
                                {count.toLocaleString("vi-VN")} /{" "}
                                {c.capacity.toLocaleString("vi-VN")}
                              </b>
                            </span>
                            <span aria-hidden="true" className="h-3 overflow-hidden bg-muted">
                              <span
                                className="block h-full rounded-r bg-emphasis"
                                style={{ width: `${(count / c.capacity) * 100}%` }}
                              />
                            </span>
                          </li>
                        );
                      })}
                  </ul>
                )}
              </QueryState>
            </section>
          </>
        );
      }}
    </QueryState>
  );
}

function MerchStock({ eventId }: { eventId: string }) {
  const merch = useMerch(eventId, true, STATS_INTERVAL_MS);
  return (
    <section className="flex flex-col gap-4 bg-card p-6 text-card-foreground">
      <h2 className="m-0 text-2xl font-extrabold">Merch còn lại</h2>
      <QueryState query={merch}>
        {(products) =>
          products.length === 0 ? (
            <p className="m-0">Sự kiện này không bán merch.</p>
          ) : (
            <ul aria-label="Merch còn lại" className="m-0 flex list-none flex-col gap-2 p-0">
              {products.flatMap((product) =>
                product.skus.map((sku) => (
                  <li key={sku.id} className="flex justify-between gap-4">
                    <span>{skuName(product, sku)}</span>
                    <b className="shrink-0">
                      {sku.available > 0 ? sku.available.toLocaleString("vi-VN") : "Hết hàng"}
                    </b>
                  </li>
                )),
              )}
            </ul>
          )
        }
      </QueryState>
    </section>
  );
}
