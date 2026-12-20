import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { resaleApi, toProblem, type ResaleSchemas } from "@/lib/api";
import { useAccount } from "@/lib/auth/account";

export type Listing = ResaleSchemas["schemas"]["ListingView"];

/** Số vé mỗi trang của sàn: 3 hàng khi lưới rộng nhất 4 cột (`resale-page.tsx`). */
export const MARKET_PAGE_SIZE = 12;

/** Vé đang bán trên sàn, lọc theo sự kiện nếu có. */
export function useMarket(eventId: string | undefined) {
  const account = useAccount();
  return useInfiniteQuery({
    queryKey: ["listings", "market", account, eventId],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      resaleApi.get("/v1/listings", {
        query: { event_id: eventId, cursor: pageParam, limit: MARKET_PAGE_SIZE },
        signal,
      }),
    getNextPageParam: (page) => page.next_cursor ?? undefined,
  });
}

/** Các tin của người dùng đang mở bán. */
export function useMyListings() {
  const account = useAccount();
  return useQuery({
    queryKey: ["listings", "mine", account],
    queryFn: async ({ signal }) => {
      const all: Listing[] = [];
      let cursor: string | undefined;
      do {
        const query = { limit: 100, cursor };
        const page = await resaleApi.get("/v1/listings/me", { query, signal });
        all.push(...page.items);
        cursor = page.next_cursor ?? undefined;
      } while (cursor);
      return all.filter((listing) => listing.status === "ACTIVE");
    },
  });
}

/** Giá gốc và giá trần của một vé (hỏi với giá 0 nên không bao giờ vượt trần). */
export function usePriceCap(ticketId: string | undefined) {
  const account = useAccount();
  return useQuery({
    queryKey: ["resale-cap", account, ticketId],
    enabled: ticketId !== undefined,
    queryFn: ({ signal }) =>
      resaleApi.post("/v1/listings/quote", {
        body: { ticket_id: ticketId ?? "", ask_price_vnd: 0 },
        signal,
      }),
  });
}

/** Đăng bán hoặc hủy bán. Server còn đang xử lý thì hỏi lại bằng đúng khóa idempotency cũ. */
function useListingAction<T>(send: (input: T, key: string) => Promise<Listing>) {
  const queryClient = useQueryClient();
  const action = useMutation({
    mutationFn: ({ input, key }: { input: T; key: string }) => send(input, key),
    retry: (count, error) => count < 5 && toProblem(error)?.status === 503,
    retryDelay: 1500,
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["listings"] }),
        queryClient.invalidateQueries({ queryKey: ["my-tickets"] }),
      ]),
  });
  return {
    run: (input: T, onSuccess?: () => void) =>
      action.mutate({ input, key: crypto.randomUUID() }, { onSuccess }),
    isPending: action.isPending,
    isError: action.isError,
  };
}

export const useSellTicket = () =>
  useListingAction((body: { ticket_id: string; ask_price_vnd: number }, key) =>
    resaleApi.post("/v1/listings", { body, headers: { "Idempotency-Key": key } }),
  );

export const useCancelListing = () =>
  useListingAction((listingId: string, key) =>
    resaleApi.post("/v1/listings/{listingId}/cancel", {
      path: { listingId },
      headers: { "Idempotency-Key": key },
    }),
  );

export type ResaleOrder = ResaleSchemas["schemas"]["ResaleOrderView"];

/** Đơn còn đổi trạng thái theo sự kiện từ payment/ticket: hỏi lại theo chu kỳ. */
export function isOpenResaleOrder(status: ResaleOrder["status"]): boolean {
  return status === "AWAITING_PAYMENT" || status === "PAID";
}

/** Mua một vé đang bán: server giữ vé cho người mua và lấy giá từ tin đăng (không tin giá client). */
export function usePurchaseListing() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (listingId: string) =>
      resaleApi.post("/v1/listings/{listingId}/purchase", {
        path: { listingId },
        headers: { "Idempotency-Key": crypto.randomUUID() },
      }),
    // Không trả Promise: mutation chờ giá trị trả về của onSettled, mà lượt tải lại sàn làm thẻ vé
    // vừa mua biến mất (tin đã có đơn giữ chỗ nên bị ẩn). Thẻ bị gỡ trước khi mutation chốt thì callback
    // `onSuccess` của lần gọi mutate (chuyển sang trang đơn) không bao giờ chạy và người mua bị bỏ lại ở sàn.
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["listings"] });
    },
  });
}

export function useResaleOrder(orderId: string) {
  const account = useAccount();
  return useQuery({
    queryKey: ["resale-order", account, orderId],
    enabled: orderId !== "",
    staleTime: 0,
    queryFn: ({ signal }) =>
      resaleApi.get("/v1/resale-orders/{orderId}", { path: { orderId }, signal }),
    refetchInterval: ({ state }) =>
      state.data && isOpenResaleOrder(state.data.status) ? 2000 : false,
  });
}

const PURCHASE_ERRORS: Record<string, string> = {
  LISTING_RESERVED: "Vé này đang có người khác giữ để thanh toán. Thử lại sau ít phút.",
  LISTING_NOT_AVAILABLE: "Vé này vừa được bán hoặc người bán đã rút tin.",
  LISTING_NOT_FOUND: "Vé này không còn trên sàn.",
  CANNOT_BUY_OWN_LISTING: "Bạn không thể mua vé do chính mình đăng bán.",
  TICKET_NOT_AVAILABLE: "Vé không còn hợp lệ để chuyển nhượng.",
};

export function purchaseErrorMessage(error: unknown): string {
  return PURCHASE_ERRORS[toProblem(error)?.code ?? ""] ?? "Lỗi: chưa mua được vé. Thử lại nhé.";
}
