import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { resaleApi, toProblem, type ResaleSchemas } from "@/lib/api";
import { useAccount } from "@/lib/auth/account";

export type Listing = ResaleSchemas["schemas"]["ListingView"];

/** Vé đang bán trên sàn, lọc theo sự kiện nếu có. */
export function useMarket(eventId: string | undefined) {
  const account = useAccount();
  return useInfiniteQuery({
    queryKey: ["listings", "market", account, eventId],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      resaleApi.get("/v1/listings", { query: { event_id: eventId, cursor: pageParam }, signal }),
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
export function usePriceCap(ticketId: string) {
  const account = useAccount();
  return useQuery({
    queryKey: ["resale-cap", account, ticketId],
    queryFn: ({ signal }) =>
      resaleApi.post("/v1/listings/quote", {
        body: { ticket_id: ticketId, ask_price_vnd: 0 },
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
    run: (input: T) => action.mutate({ input, key: crypto.randomUUID() }),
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
