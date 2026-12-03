import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { toProblem } from "@/lib/api";
import { useAccount } from "@/lib/auth/account";
import { apiClient } from "@/lib/http/client";

interface Ticket {
  id: string;
  order_id: string;
  status: string;
  seat_id: string | null;
}
const message = (error: unknown) =>
  toProblem(error)?.detail ?? "Không kết nối được dịch vụ. Thử lại bằng nút bên dưới.";

export function TicketsPage() {
  const account = useAccount();
  const tickets = useQuery({
    queryKey: ["my-tickets", account],
    queryFn: async () =>
      (
        await apiClient.get<{ items: Ticket[]; next_cursor: string | null }>("/ticket/v1/tickets", {
          params: { limit: 100 },
        })
      ).data,
    refetchInterval: 5000,
  });
  const [active, setActive] = useState<string>();
  const qr = useQuery({
    queryKey: ["ticket-token", account, active],
    enabled: !!active,
    queryFn: async () =>
      (
        await apiClient.get<{ token: string; qr_payload: string; expires_at: string }>(
          `/ticket/v1/tickets/${active}/token`,
        )
      ).data,
    refetchInterval: 15000,
  });
  return (
    <main className="mx-auto max-w-3xl space-y-5 px-5 py-10">
      <h1 className="text-3xl font-bold">Vé của tôi</h1>
      {tickets.isPending && <p>Đang tải vé…</p>}
      {tickets.isError && <p role="alert">{message(tickets.error)}</p>}
      {tickets.data?.items.length === 0 && (
        <p>Chưa có vé được phát hành. Hệ thống có thể đang xử lý sau IPN.</p>
      )}
      {tickets.data?.items.map((t) => (
        <article className="space-y-2 rounded border p-4" key={t.id}>
          <p>Vé {t.id}</p>
          <p>
            Đơn {t.order_id} · {t.status}
          </p>
          <Button disabled={t.status !== "ACTIVE"} onClick={() => setActive(t.id)}>
            Xem mã vé
          </Button>
        </article>
      ))}
      {qr.isError && <p role="alert">{message(qr.error)}</p>}
      {qr.data && (
        <section>
          <h2>Mã vé hiện tại</h2>
          <strong className="text-4xl">{qr.data.token}</strong>
          <p>Hết hạn {new Date(qr.data.expires_at).toLocaleTimeString("vi-VN")}</p>
          <pre className="whitespace-pre-wrap break-all">{qr.data.qr_payload}</pre>
        </section>
      )}
    </main>
  );
}
