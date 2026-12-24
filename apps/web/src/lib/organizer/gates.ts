import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { toProblem, type TicketSchemas } from "@/lib/api";
import { allPages, orgKeys } from "./api";
import { organizerTicketApi } from "./tenant";

// Cổng soát vé của một sự kiện: ticket-service, token tenant.

export type Gate = TicketSchemas["schemas"]["OrganizerGateView"];

export interface GateOverview {
  gates: Gate[];
  /** Vé đã bán chưa vào cổng nào: chưa soát được. */
  unassigned: number;
}

const gatesKey = (orgId: string, eventId: string) =>
  [...orgKeys.event(orgId, eventId), "gates"] as const;

const key = () => ({ "Idempotency-Key": crypto.randomUUID() });

export function useGates(orgId: string, eventId: string) {
  return useQuery({
    queryKey: gatesKey(orgId, eventId),
    // Vé vẫn đang bán thì số vé chưa có cổng đổi liên tục.
    refetchInterval: 15_000,
    queryFn: async (): Promise<GateOverview> => {
      let unassigned = 0;
      const gates = await allPages<Gate>(async (cursor) => {
        const page = await organizerTicketApi.get("/v1/gates", {
          query: { event_id: eventId, cursor },
        });
        unassigned = page.unassigned_ticket_count;
        return page;
      });
      return { gates, unassigned };
    },
  });
}

/** Lệnh ghi về cổng: xong (kể cả lỗi) thì tải lại để màn hình khớp máy chủ. */
function useGateMutation<V, R>(orgId: string, eventId: string, run: (value: V) => Promise<R>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSettled: () => queryClient.invalidateQueries({ queryKey: gatesKey(orgId, eventId) }),
  });
}

export function useCreateGate(orgId: string, eventId: string) {
  return useGateMutation(orgId, eventId, (name: string) =>
    organizerTicketApi.post("/v1/gates", {
      headers: key(),
      body: { event_id: eventId, name },
    }),
  );
}

export function useAssignStaff(orgId: string, eventId: string) {
  return useGateMutation(orgId, eventId, (input: { gateId: string; staffId: string }) =>
    organizerTicketApi.post("/v1/gates/{gateId}/staff", {
      path: { gateId: input.gateId },
      headers: key(),
      body: { staff_user_id: input.staffId },
    }),
  );
}

export function useUnassignStaff(orgId: string, eventId: string) {
  return useGateMutation(orgId, eventId, (input: { gateId: string; staffId: string }) =>
    organizerTicketApi.post("/v1/gates/{gateId}/staff/revoke", {
      path: { gateId: input.gateId },
      headers: key(),
      body: { staff_user_id: input.staffId },
    }),
  );
}

export function useAssignRemainingTickets(orgId: string, eventId: string) {
  return useGateMutation(orgId, eventId, (gateId: string) =>
    organizerTicketApi.post("/v1/gates/{gateId}/tickets/unassigned", {
      path: { gateId },
      headers: key(),
    }),
  );
}

const MESSAGES: Record<string, string> = {
  GATE_NAME_EXISTS: "Sự kiện đã có cổng tên này. Chọn tên khác.",
  EVENT_NOT_READY: "Hệ thống soát vé chưa nhận được sự kiện. Đợi vài giây rồi thử lại.",
  EVENT_CANCELLED: "Sự kiện đã hủy nên không gán cổng được.",
  TENANT_MISMATCH: "Phiên ban tổ chức đã hết. Tải lại trang để tiếp tục.",
  FORBIDDEN: "Tài khoản không có quyền quản lý cổng của sự kiện này.",
};

export function gateErrorMessage(error: unknown): string {
  const problem = toProblem(error);
  const known = problem && MESSAGES[problem.code];
  if (known) return known;
  if (problem && problem.status < 500) return problem.detail ?? "Có lỗi xảy ra, thử lại sau.";
  if (isAxiosError(error) && error.response) {
    return `Máy chủ báo lỗi (HTTP ${error.response.status}). Thử lại sau.`;
  }
  return "Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.";
}
