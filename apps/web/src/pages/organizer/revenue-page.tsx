import { useState } from "react";
import { SalesSummaryPanel } from "@/components/ai/organizer-ai";
import { useOrgEvents } from "@/lib/organizer/api";
import type { Period } from "@/lib/organizer/period";
import { ON_SALE } from "@/lib/organizer/stats";
import { QueryState } from "../admin/admin-layout";
import { EventScope } from "./event-scope";
import { useOrganizer } from "./organizer-context";
import { DailyRevenue, RecentOrders, RevenueOverview } from "./revenue";

/**
 * Trang Doanh thu của ban tổ chức: tổng mọi sự kiện đã công khai, doanh thu từng sự kiện, rồi chi
 * tiết một sự kiện (theo ngày và đơn gần đây). Bộ lọc thời gian áp dụng cho cả trang.
 */
export function OrganizerRevenuePage() {
  const { organizerId } = useOrganizer();
  const events = useOrgEvents(organizerId);
  const [period, setPeriod] = useState<Period | null>(null);
  return (
    <div className="flex w-full flex-col gap-12">
      <QueryState query={events}>
        {(all) => {
          const published = all.filter((event) => ON_SALE.includes(event.status));
          return (
            <>
              <RevenueOverview
                organizerId={organizerId}
                events={published}
                period={period}
                onPeriod={setPeriod}
              />
              {published.length > 0 ? (
                <EventScope
                  heading="h2"
                  accepts={(event) => ON_SALE.includes(event.status)}
                  empty="Chưa có sự kiện nào được công khai."
                >
                  {(event) => (
                    <>
                      <SalesSummaryPanel key={event.id} eventId={event.id} />
                      <DailyRevenue organizerId={organizerId} eventId={event.id} period={period} />
                      <RecentOrders organizerId={organizerId} eventId={event.id} period={period} />
                    </>
                  )}
                </EventScope>
              ) : null}
            </>
          );
        }}
      </QueryState>
    </div>
  );
}
