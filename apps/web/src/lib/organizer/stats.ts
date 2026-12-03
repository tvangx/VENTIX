import { useQuery } from "@tanstack/react-query";
import { allPages, orgKeys } from "./api";
import { organizerApi, organizerFinanceApi } from "./tenant";

/** Finance chưa có SSE nên trang tổng quan hỏi lại theo chu kỳ này. */
export const STATS_INTERVAL_MS = 3000;

export function useSalesStats(orgId: string, eventId: string) {
  return useQuery({
    queryKey: [...orgKeys.event(orgId, eventId), "stats"],
    queryFn: () =>
      organizerFinanceApi.get("/v1/organizer/events/{id}/stats", { path: { id: eventId } }),
    refetchInterval: STATS_INTERVAL_MS,
  });
}

/** Tên, giá và sức chứa của hạng vé; finance chỉ trả id hạng vé. */
export function useTicketClasses(orgId: string, eventId: string) {
  return useQuery({
    queryKey: [...orgKeys.event(orgId, eventId), "ticket-classes"],
    queryFn: () =>
      allPages((cursor) =>
        organizerApi.get("/v1/organizer/events/{eventId}/ticket-classes", {
          path: { eventId },
          query: { cursor },
        }),
      ),
  });
}
