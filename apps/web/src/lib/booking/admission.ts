import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { z } from "zod";
import { bookingApi } from "@/lib/api";
import { useAccount } from "@/lib/auth/account";
import { openEventStream, wait } from "@/lib/http/event-stream";

const StatusSchema = z.object({
  status: z.enum(["waiting", "admitted", "not_joined", "disabled"]),
  /** Số người đứng trước. */
  position: z.number().nullable(),
  estimated_wait_sec: z.number().nullable(),
  admission_token: z.string().optional(),
  expires_at: z.string().optional(),
});
type QueueStatus = z.infer<typeof StatusSchema>;
export type Admission = QueueStatus & { reconnecting?: boolean };

const RECONNECT_MIN_MS = 1000;
const RECONNECT_MAX_MS = 15_000;

/** Được đặt vé: đã tới lượt, hoặc đợt bán không có hàng chờ. */
export function isAdmitted(admission: Admission | undefined): boolean {
  return admission?.status === "admitted" || admission?.status === "disabled";
}

/**
 * Vào hàng chờ và đợi tới lượt, báo vị trí qua `onWaiting`. Mất kết nối thì vào lại: booking giữ
 * nguyên vị trí của người đã ở trong hàng.
 */
async function queueUp(
  eventId: string,
  signal: AbortSignal,
  onWaiting: (admission: Admission) => void,
): Promise<Admission> {
  let last: QueueStatus | undefined;
  let delay = RECONNECT_MIN_MS;
  while (true) {
    try {
      last = StatusSchema.parse(
        await bookingApi.post("/v1/queue/join", { body: { event_id: eventId }, signal }),
      );
      if (isAdmitted(last)) return last;
      onWaiting(last);
      const stream = openEventStream("/booking/v1/queue/status", {
        params: { event_id: eventId },
        signal,
      });
      for await (const { event, data } of stream) {
        if (event !== "status") break;
        const next = StatusSchema.parse(JSON.parse(data));
        if (isAdmitted(next)) return next;
        if (next.status !== "waiting") break;
        last = next;
        delay = RECONNECT_MIN_MS;
        onWaiting(last);
      }
    } catch (error) {
      if (signal.aborted || !last || isRejected(error)) throw error;
    }
    onWaiting({ ...last, reconnecting: true });
    // Độ lệch ngẫu nhiên để cả nghìn trình duyệt không nối lại cùng lúc.
    await wait(delay * (0.5 + Math.random() / 2), signal);
    delay = Math.min(delay * 2, RECONNECT_MAX_MS);
  }
}

/** Booking từ chối hẳn (hết đợt bán, hết phiên đăng nhập), thử lại cũng vô ích. */
function isRejected(error: unknown): boolean {
  const status = isAxiosError(error) ? (error.response?.status ?? 0) : 0;
  return status >= 400 && status < 500 && status !== 429;
}

/** Lượt đặt vé của người dùng cho một sự kiện; phòng chờ, chọn ghế và đặt vé dùng chung. */
export function useAdmission(eventId: string, enabled = true) {
  const account = useAccount();
  const queryClient = useQueryClient();
  const queryKey = ["admission", account, eventId];
  return useQuery({
    queryKey,
    enabled,
    queryFn: ({ signal }) =>
      queueUp(eventId, signal, (admission) => {
        if (!signal.aborted) queryClient.setQueryData<Admission>(queryKey, admission);
      }),
    retry: false,
    staleTime: ({ state: { data, dataUpdatedAt } }) => {
      if (!isAdmitted(data)) return 0;
      return data?.expires_at ? Math.max(Date.parse(data.expires_at) - dataUpdatedAt, 0) : 240_000;
    },
  });
}

export function admissionHeaders(token: string | undefined): Record<string, string> {
  return token ? { "X-Admission-Token": token } : {};
}
