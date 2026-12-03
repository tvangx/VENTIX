import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { bookingApi } from "@/lib/api";
import { useAccount } from "@/lib/auth/account";
import { openEventStream } from "@/lib/http/event-stream";

const StatusSchema = z.object({ admission_token: z.string().optional() });

/** Vào hàng chờ và đợi tới lượt. Trả undefined khi đợt bán không có hàng chờ. */
async function admit(eventId: string, signal: AbortSignal): Promise<string | undefined> {
  const joined = await bookingApi.post("/v1/queue/join", { body: { event_id: eventId }, signal });
  if (joined.status === "disabled" || joined.admission_token) return joined.admission_token;
  const stream = openEventStream("/booking/v1/queue/status", {
    params: { event_id: eventId },
    signal,
  });
  for await (const { event, data } of stream) {
    if (event === "error") break;
    const token = StatusSchema.parse(JSON.parse(data)).admission_token;
    if (token) return token;
  }
  throw new Error("Queue closed before admission");
}

/** Quyền đặt vé của người dùng cho một sự kiện; trang chọn ghế và trang đặt vé dùng chung. */
export function useAdmission(eventId: string, enabled = true) {
  const account = useAccount();
  return useQuery({
    queryKey: ["admission", account, eventId],
    enabled,
    queryFn: async ({ signal }) => ({ token: await admit(eventId, signal) }),
    retry: false,
    staleTime: 240_000,
  });
}

export function admissionHeaders(token: string | undefined): Record<string, string> {
  return token ? { "X-Admission-Token": token } : {};
}
