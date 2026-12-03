import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { eventApi, financeApi, identityApi, paymentApi } from "@/lib/api";
import { useAccount } from "@/lib/auth/account";
import { allPages } from "@/lib/organizer/api";

const newKey = () => ({ "Idempotency-Key": crypto.randomUUID() });

function useAdminQuery<T>(key: readonly unknown[], queryFn: () => Promise<T>) {
  const account = useAccount();
  return useQuery({ queryKey: ["admin", account, ...key], queryFn, staleTime: 0 });
}

/** Lệnh của Admin; xong (kể cả lỗi) thì tải lại dữ liệu quản trị. */
function useAdminAction<I, O>(mutationFn: (input: I) => Promise<O>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["admin"] }),
  });
}

type Decision = "APPROVED" | "REJECTED";

export const usePendingOrganizers = () =>
  useAdminQuery(["organizers"], () =>
    allPages(async (cursor) => {
      const query = { status: "PENDING" as const, cursor };
      const page = await identityApi.get("/v1/admin/organizer-applications", { query });
      return { items: page.data, next_cursor: page.next_cursor };
    }),
  );

export const useOrganizerProfile = (organizerId: string) =>
  useAdminQuery(["organizer", organizerId], () =>
    identityApi.get("/v1/organizer-applications/{organizerId}", { path: { organizerId } }),
  );

export const useDecideOrganizer = () =>
  useAdminAction((input: { organizerId: string; version: number; decision: Decision }) =>
    identityApi.patch("/v1/admin/organizer-applications/{organizerId}", {
      path: { organizerId: input.organizerId },
      body: { version: input.version, decision: input.decision },
    }),
  );

export const usePendingEvents = () =>
  useAdminQuery(["events"], () =>
    allPages((cursor) => eventApi.get("/v1/admin/events", { query: { cursor } })),
  );

export const useEventReview = (id: string) =>
  useAdminQuery(["event", id], () => eventApi.get("/v1/admin/events/{id}", { path: { id } }));

export const useDecideEvent = () =>
  useAdminAction((input: { id: string; version: number; decision: Decision; reason?: string }) => {
    const { id, ...body } = input;
    return eventApi.post("/v1/admin/events/{id}/decision", {
      path: { id },
      body,
      headers: newKey(),
    });
  });

export const usePublishedEvents = () =>
  useAdminQuery(["published"], () =>
    allPages((cursor) => eventApi.get("/v1/events", { query: { cursor } })),
  );

/** Các khoản hoàn tiền đã thử hết lượt, cần Admin cho chạy lại. */
export const useFailedRefunds = () =>
  useAdminQuery(["refunds"], () =>
    allPages(async (cursor) => {
      const query = { status: "NEEDS_MANUAL" as const, cursor };
      const page = await paymentApi.get("/v1/admin/refunds", { query });
      return { items: page.items ?? [], next_cursor: page.next_cursor ?? null };
    }),
  );

export const useRefundBatch = (id: string) =>
  useAdminQuery(["batch", id], () =>
    paymentApi.get("/v1/admin/refund-batches/{id}", { path: { id } }),
  );

/** Mỗi sự kiện chỉ có một lô: gửi lại trả về lô cũ. */
export const useRefundEvent = () =>
  useAdminAction((body: { event_id: string; reason: string }) =>
    paymentApi.post("/v1/admin/refund-batches", { body, headers: newKey() }),
  );

export const useRetryRefund = () =>
  useAdminAction((id: string) =>
    paymentApi.post("/v1/admin/refunds/{id}/retry", { path: { id }, headers: newKey() }),
  );

/** `count` dòng mới nhất. API chỉ đọc từ cũ tới mới nên bắt đầu từ gần cuối chuỗi. */
export const useAuditLog = (count: number) =>
  useAdminQuery(["audit", count], async () => {
    const chain = await financeApi.get("/v1/admin/audit/verify");
    const start = chain.checked - count;
    const rows = await allPages((cursor) =>
      financeApi.get("/v1/admin/audit", {
        query: { limit: "200", cursor: cursor ?? (start > 0 ? String(start) : undefined) },
      }),
    );
    // Tự sắp theo số: API đang sắp `id` như chuỗi chữ ("10" trước "2").
    rows.sort((a, b) => Number(b.id) - Number(a.id));
    return { chain, rows, hasMore: start > 0 };
  });

export const useDeadLetters = () =>
  useAdminQuery(["dlq"], async () => {
    const rows = await allPages((cursor) =>
      financeApi.get("/v1/admin/dlq", { query: { limit: "200", cursor } }),
    );
    return rows.filter((row) => row.status === "PENDING" || row.status === "REPLAY_PENDING");
  });

export const useReplay = () =>
  useAdminAction((id: string) => financeApi.post("/v1/admin/dlq/{id}/replay", { path: { id } }));
