import { PickupDesk, type PickupDeskApi } from "@/components/merch/pickup-desk";
import { Panel } from "@/components/ui/panel";
import { toProblem } from "@/lib/api";
import { organizerMerchApi } from "@/lib/organizer/tenant";

const api: PickupDeskApi = {
  lookup: (code) => organizerMerchApi.post("/v1/pickup-desk/lookup", { body: { code } }),
  handOver: (code, key) =>
    organizerMerchApi.post("/v1/pickup-desk/hand-over", {
      body: { code },
      headers: { "Idempotency-Key": key },
    }),
  errorCode: (error) => toProblem(error)?.code,
};

/** Phát merch tại quầy của sự kiện đang chọn. */
export function PickupDeskPanel({ eventId }: { eventId: string }) {
  return (
    <Panel
      title="Phát hàng"
      description="Quét QR nhận merch của khách để biết cần đưa những món gì. Mỗi đơn phát một lần."
    >
      <PickupDesk api={api} eventId={eventId} />
    </Panel>
  );
}
