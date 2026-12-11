import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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

export type RefundStatus = "PENDING" | "PROCESSING" | "SUCCEEDED" | "NEEDS_MANUAL";

/**
 * Các khoản hoàn tiền theo trạng thái (rỗng = mọi trạng thái) và mã đơn (rỗng = mọi đơn), phân trang
 * cursor. Server đã sắp mới nhất trước nên không sắp lại ở đây.
 */
export type RefundSort = "created_at_desc" | "created_at_asc";

/** Server sắp theo thời gian tạo (ADR-0033); mặc định mới nhất trước. */
export function useRefunds(
  status: RefundStatus | "",
  orderId = "",
  sort: RefundSort = "created_at_desc",
) {
  const account = useAccount();
  return useInfiniteQuery({
    queryKey: ["admin", account, "refunds", status, orderId, sort],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => {
      const page = await paymentApi.get("/v1/admin/refunds", {
        query: {
          status: status || undefined,
          order_id: orderId || undefined,
          sort,
          cursor: pageParam,
        },
      });
      return { items: page.items ?? [], next_cursor: page.next_cursor ?? null };
    },
    getNextPageParam: (page) => page.next_cursor ?? undefined,
  });
}

/** Hoàn tiền một đơn đã thanh toán theo mã đơn. */
export const useRefundOrder = () =>
  useAdminAction((body: { order_id: string; reason: string }) =>
    paymentApi.post("/v1/admin/refunds", { body, headers: newKey() }),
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

export interface AuditFilters {
  action: string;
  resource_type: string;
}

/**
 * `count` dòng mới nhất. API chỉ đọc từ cũ tới mới nên bắt đầu từ gần cuối chuỗi; khi lọc theo thao tác
 * hoặc loại đối tượng thì đọc cả chuỗi (đã lọc ở server) rồi lấy `count` dòng mới nhất.
 */
export const useAuditLog = (
  count: number,
  filters: AuditFilters = { action: "", resource_type: "" },
) =>
  useAdminQuery(["audit", count, filters], async () => {
    const chain = await financeApi.get("/v1/admin/audit/verify");
    const filtered = Boolean(filters.action || filters.resource_type);
    const start = filtered ? 0 : chain.checked - count;
    const rows = await allPages((cursor) =>
      financeApi.get("/v1/admin/audit", {
        query: {
          limit: "200",
          cursor: cursor ?? (start > 0 ? String(start) : undefined),
          action: filters.action || undefined,
          resource_type: filters.resource_type || undefined,
        },
      }),
    );
    // Tự sắp theo số: API đang sắp `id` như chuỗi chữ ("10" trước "2").
    rows.sort((a, b) => Number(b.id) - Number(a.id));
    return {
      chain,
      rows: filtered ? rows.slice(0, count) : rows,
      hasMore: filtered ? rows.length > count : start > 0,
    };
  });

export const useDeadLetters = (showAll = false) =>
  useAdminQuery(["dlq", showAll], async () => {
    const rows = await allPages((cursor) =>
      financeApi.get("/v1/admin/dlq", { query: { limit: "200", cursor } }),
    );
    return showAll
      ? rows
      : rows.filter((row) => row.status === "PENDING" || row.status === "REPLAY_PENDING");
  });

/** Bỏ qua tin lỗi không phát lại được (ví dụ sai schema). Không hoàn tác. */
export const useDiscard = () =>
  useAdminAction((id: string) => financeApi.post("/v1/admin/dlq/{id}/discard", { path: { id } }));

export const useReplay = () =>
  useAdminAction((id: string) => financeApi.post("/v1/admin/dlq/{id}/replay", { path: { id } }));

// ---------- Đối soát payment với cổng thanh toán (payment-service, ADR-0031) ----------

export type ReconciliationRun = NonNullable<
  Awaited<ReturnType<typeof paymentApi.get<"/v1/admin/payment-reconciliation/runs">>>["items"]
>[number];

/** Các đợt đối soát, mới nhất trước. Còn đợt đang chạy thì tự tải lại để thấy kết quả. */
export function useReconciliationRuns() {
  const account = useAccount();
  return useInfiniteQuery({
    queryKey: ["admin", account, "gateway-reconciliation", "runs"],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => {
      const page = await paymentApi.get("/v1/admin/payment-reconciliation/runs", {
        query: { cursor: pageParam },
      });
      return { items: page.items ?? [], next_cursor: page.next_cursor ?? null };
    },
    getNextPageParam: (page) => page.next_cursor ?? undefined,
    refetchInterval: (query) =>
      query.state.data?.pages.some((page) => page.items.some((run) => run.status === "RUNNING"))
        ? 3000
        : false,
  });
}

/** Chênh lệch do một đợt phát hiện lần đầu. */
export function useReconciliationDiscrepancies(runId: string) {
  const account = useAccount();
  return useInfiniteQuery({
    queryKey: ["admin", account, "gateway-reconciliation", "discrepancies", runId],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => {
      const page = await paymentApi.get(
        "/v1/admin/payment-reconciliation/runs/{id}/discrepancies",
        {
          path: { id: runId },
          query: { cursor: pageParam },
        },
      );
      return { items: page.items ?? [], next_cursor: page.next_cursor ?? null };
    },
    getNextPageParam: (page) => page.next_cursor ?? undefined,
  });
}

/** Chạy đối soát ngay (bất đồng bộ, 202). Mỗi lần bấm một Idempotency-Key mới. */
export const useRunReconciliation = () =>
  useAdminAction(() =>
    paymentApi.post("/v1/admin/payment-reconciliation/run", { headers: newKey() }),
  );
