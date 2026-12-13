import { useQueries, useQuery } from "@tanstack/react-query";
import { allPages, orgKeys, type OrgEvent } from "./api";
import { organizerApi, organizerFinanceApi, organizerTicketApi } from "./tenant";

/** Sự kiện đã công khai (có thể có đơn): trang tổng quan và doanh thu chỉ xét các trạng thái này. */
export const ON_SALE: readonly OrgEvent["status"][] = ["PUBLISHED", "ENDED", "CANCELLED"];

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

/** Trang tổng doanh thu hỏi lại chậm hơn (nhiều sự kiện cùng lúc). */
export const OVERVIEW_INTERVAL_MS = 30_000;

function statsOptions(orgId: string, eventId: string, refetchInterval: number) {
  return {
    queryKey: [...orgKeys.event(orgId, eventId), "stats"],
    queryFn: () =>
      organizerFinanceApi.get("/v1/organizer/events/{id}/stats", { path: { id: eventId } }),
    refetchInterval,
  };
}

/** Doanh thu đã thanh toán của nhiều sự kiện (dùng chung cache với số liệu từng sự kiện). */
export function useRevenueOverview(orgId: string, eventIds: readonly string[]) {
  return useQueries({
    queries: eventIds.map((id) => statsOptions(orgId, id, OVERVIEW_INTERVAL_MS)),
    combine: (results) => ({
      pending: results.some((r) => r.isPending),
      failed: results.length > 0 && results.every((r) => r.isError),
      rows: results.flatMap((r) => (r.data ? [r.data] : [])),
    }),
  });
}

function dailyOptions(orgId: string, eventId: string) {
  return {
    queryKey: [...orgKeys.event(orgId, eventId), "daily-sales"],
    queryFn: () =>
      organizerFinanceApi.get("/v1/organizer/events/{id}/daily-sales", { path: { id: eventId } }),
    refetchInterval: OVERVIEW_INTERVAL_MS,
  };
}

/** Vé và doanh thu vé theo ngày (giờ Việt Nam); finance chỉ trả những ngày có đơn. */
export function useDailySales(orgId: string, eventId: string) {
  return useQuery(dailyOptions(orgId, eventId));
}

/** Số liệu theo ngày của nhiều sự kiện, để lọc doanh thu theo kỳ. Thiếu một sự kiện là tổng sai: báo lỗi. */
export function useDailyOverview(orgId: string, eventIds: readonly string[]) {
  return useQueries({
    queries: eventIds.map((id) => dailyOptions(orgId, id)),
    combine: (results) => ({
      pending: results.some((r) => r.isPending),
      failed: results.some((r) => r.isError),
      rows: results.flatMap((r) => (r.data ? [r.data] : [])),
    }),
  });
}

/** Đơn đã thanh toán mới nhất của sự kiện (không có thông tin người mua). */
export function useRecentOrders(orgId: string, eventId: string, limit: number) {
  return useQuery({
    queryKey: [...orgKeys.event(orgId, eventId), "orders", limit],
    queryFn: () =>
      organizerFinanceApi.get("/v1/organizer/events/{id}/orders", {
        path: { id: eventId },
        query: { limit: String(limit) },
      }),
    refetchInterval: OVERVIEW_INTERVAL_MS,
  });
}

/** Tổng tiền (VND) theo nhóm từ dòng doanh thu của finance (chuỗi số nguyên). */
export function grossOf(
  revenue: readonly { category: string; gross_vnd: string }[],
  category: "TICKET" | "MERCH",
): number {
  return Number(revenue.find((row) => row.category === category)?.gross_vnd ?? 0);
}

/** Số vé đã check-in trên số vé còn hiệu lực của sự kiện. */
export function useCheckInStats(orgId: string, eventId: string) {
  return useQuery({
    queryKey: [...orgKeys.event(orgId, eventId), "check-in"],
    queryFn: () =>
      organizerTicketApi.get("/v1/organizer/events/{eventId}/check-in-stats", {
        path: { eventId },
      }),
    refetchInterval: OVERVIEW_INTERVAL_MS,
  });
}
