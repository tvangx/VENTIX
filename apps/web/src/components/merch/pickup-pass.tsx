import { QRCodeSVG } from "qrcode.react";
import { formatDateTime } from "@/lib/catalog/format";
import { spacedCode, type Pickup } from "@/lib/merch/pickups";
import { PickupItems } from "./pickup-items";

/** Phiếu nhận merch của một đơn. Khác hẳn vé (nền thẻ, viền nét đứt) để không đưa nhầm ở cổng. */
export function PickupPass({ pickup, eventTitle }: { pickup: Pickup; eventTitle?: string }) {
  const waiting = pickup.status === "PENDING";
  return (
    <article
      aria-label={`Merch ${eventTitle ?? "của đơn"}`}
      className="flex w-full flex-col gap-5 rounded-[1.25rem] border-[3px] border-dashed border-foreground/35 bg-card p-5 text-card-foreground md:p-6"
    >
      <header className="flex flex-wrap items-start justify-between gap-2">
        <b className="min-w-0 text-xl leading-tight font-extrabold break-words">
          {eventTitle ?? "Merch sự kiện"}
        </b>
        <span className="text-[0.9375rem] font-bold">{statusText(pickup)}</span>
      </header>
      <PickupItems items={pickup.items} />
      {waiting ? (
        <div className="mt-auto flex flex-col items-center gap-3 border-t-[3px] border-dashed border-foreground/20 pt-5 text-center">
          <div className="rounded-[1.125rem] bg-white p-3">
            <QRCodeSVG
              value={pickup.qr_payload}
              size={180}
              title="Mã QR nhận merch"
              className="block max-w-full"
            />
          </div>
          <b className="font-mono text-xl tracking-[0.08em]">{spacedCode(pickup.code)}</b>
          <p className="m-0 max-w-[34ch] text-[0.9375rem] leading-snug">
            <b>Dùng ở quầy merch, không dùng để vào cổng.</b> Ai có mã này cũng nhận được hàng, đừng
            gửi cho người khác.
          </p>
        </div>
      ) : null}
    </article>
  );
}

function statusText({ status, picked_up_at }: Pickup): string {
  if (status === "PICKED_UP" && picked_up_at) return `Đã nhận lúc ${formatDateTime(picked_up_at)}`;
  return status === "CANCELLED" ? "Đã hoàn tiền" : "Chưa nhận";
}
