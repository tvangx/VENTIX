import { SalesSummaryPanel } from "@/components/ai/organizer-ai";
import { useOrgEvents } from "@/lib/organizer/api";
import { ON_SALE } from "@/lib/organizer/stats";
import { QueryState } from "../admin/admin-layout";
import { EventScope } from "./event-scope";
import { useOrganizer } from "./organizer-context";
import { DailyRevenue, RecentOrders, RevenueOverview } from "./revenue";

/**
 * Trang Doanh thu của ban tổ chức: tổng mọi sự kiện đã công khai, doanh thu từng sự kiện, rồi chi
 * tiết một sự kiện (theo ngày và đơn gần đây).
 */
export function OrganizerRevenuePage() {
  const { organizerId } = useOrganizer();
  const events = useOrgEvents(organizerId);
  return (
    <div className="flex w-full flex-col gap-12">
      <QueryState query={events}>
        {(all) => {
          const published = all.filter((event) => ON_SALE.includes(event.status));
          return (
            <>
              <RevenueOverview organizerId={organizerId} events={published} />
              {published.length > 0 ? (
                <EventScope
                  heading="h2"
                  accepts={(event) => ON_SALE.includes(event.status)}
                  empty="Chưa có sự kiện nào được công khai."
                >
                  {(event) => (
                    <>
                      <SalesSummaryPanel key={event.id} eventId={event.id} />
                      <DailyRevenue organizerId={organizerId} eventId={event.id} />
                      <RecentOrders organizerId={organizerId} eventId={event.id} />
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
