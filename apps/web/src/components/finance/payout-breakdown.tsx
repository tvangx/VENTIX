import { Badge, InfoGrid, Panel } from "@/components/ui/panel";
import { formatDateTime, formatVnd } from "@/lib/catalog/format";
import {
  PAYOUT_STATUS_LABELS,
  SOURCE_LABELS,
  vnd,
  type PayoutDetail,
  type PayoutStatus,
} from "@/lib/finance/payouts";

// Chi tiết một đợt quyết toán, dùng chung cho ban tổ chức và Admin: cách tính tiền, tài khoản nhận
// (bản chụp lúc lập lệnh, số đã che), mốc xử lý và từng đơn được gộp vào đợt.

const OFFSET_LABELS: Record<PayoutDetail["clawback_offsets"][number]["status"], string> = {
  RESERVED: "đang giữ để trừ",
  APPLIED: "đã trừ",
  RELEASED: "đã nhả lại",
};

export function PayoutStatusBadge({ status }: { status: PayoutStatus }) {
  const tone =
    status === "PAID"
      ? "positive"
      : status === "REJECTED" || status === "CANCELLED"
        ? "muted"
        : "neutral";
  return <Badge tone={tone}>{PAYOUT_STATUS_LABELS[status]}</Badge>;
}

export function PayoutBreakdown({ payout }: { payout: PayoutDetail }) {
  const fee = Math.round(payout.platform_fee_rate * 1000) / 10;
  const timeline: [string, string | null | undefined][] = [
    ["Lập lệnh", payout.created_at],
    ["Duyệt", payout.approved_at],
    ["Chuyển khoản", payout.paid_at],
  ];
  const reason = payout.rejection_reason ?? payout.cancellation_reason ?? payout.hold_reason;
  return (
    <>
      <Panel title="Cách tính" actions={<PayoutStatusBadge status={payout.status} />}>
        <dl className="m-0 grid max-w-xl grid-cols-[1fr_auto] gap-x-6 gap-y-2 tabular-nums">
          <dt>Doanh thu (gồm VAT)</dt>
          <dd className="m-0 text-right">{formatVnd(vnd(payout.gross_vnd))}</dd>
          <dt>Trừ VAT</dt>
          <dd className="m-0 text-right">−{formatVnd(vnd(payout.vat_vnd))}</dd>
          <dt>Phí nền tảng ({fee}%)</dt>
          <dd className="m-0 text-right">−{formatVnd(vnd(payout.platform_fee_vnd))}</dd>
          {vnd(payout.clawback_deducted_vnd) > 0 ? (
            <>
              <dt>Cấn trừ công nợ thu hồi</dt>
              <dd className="m-0 text-right">−{formatVnd(vnd(payout.clawback_deducted_vnd))}</dd>
            </>
          ) : null}
          <dt className="border-t border-foreground/15 pt-2 font-bold">Số tiền chuyển</dt>
          <dd className="m-0 border-t border-foreground/15 pt-2 text-right text-xl font-extrabold">
            {formatVnd(vnd(payout.payout_amount_vnd))}
          </dd>
        </dl>
        {reason ? (
          <p className="m-0 text-[0.9375rem]">
            <b>Lý do: </b>
            {reason}
          </p>
        ) : null}
        {payout.clawback_offsets.length > 0 ? (
          <div className="flex flex-col gap-2">
            <b className="text-sm tracking-[0.06em] text-muted-foreground uppercase">
              Cấn trừ công nợ thu hồi
            </b>
            <ul aria-label="Cấn trừ công nợ" className="m-0 flex list-none flex-col gap-1 p-0">
              {payout.clawback_offsets.map((offset) => (
                <li key={offset.id} className="flex flex-wrap justify-between gap-3 tabular-nums">
                  <span>
                    {formatDateTime(offset.created_at)} · {OFFSET_LABELS[offset.status]}
                  </span>
                  <b>−{formatVnd(vnd(offset.amount_vnd))}</b>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </Panel>

      <Panel title="Thông tin chuyển khoản">
        <InfoGrid
          columns={3}
          items={[
            ["Ngân hàng", `${payout.bank_snapshot.bank_name} (${payout.bank_snapshot.bank_code})`],
            ["Chủ tài khoản", payout.bank_snapshot.account_holder_name],
            ["Số tài khoản", payout.bank_snapshot.account_number_masked],
            ["Nguồn", SOURCE_LABELS[payout.bank_account_source]],
            ["Mã giao dịch ngân hàng", payout.bank_reference ?? "—"],
            [
              "Kỳ doanh thu",
              `${formatDateTime(payout.period_start)} – ${formatDateTime(payout.period_end)}`,
            ],
          ]}
        />
        <ol aria-label="Mốc xử lý" className="m-0 flex list-none flex-wrap gap-x-8 gap-y-2 p-0">
          {timeline.map(([label, at]) => (
            <li key={label} className={at ? "" : "opacity-50"}>
              <span className="text-sm text-muted-foreground">{label}: </span>
              <b>{at ? formatDateTime(at) : "chưa"}</b>
            </li>
          ))}
        </ol>
      </Panel>

      <Panel title={`Các đơn trong đợt (${payout.items.length})`}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] border-collapse text-[0.9375rem] tabular-nums [&_td]:px-3 [&_th]:px-3 [&_td:first-child]:pl-0 [&_th:first-child]:pl-0 [&_td:last-child]:pr-0 [&_th:last-child]:pr-0">
            <thead>
              <tr className="text-left text-sm text-muted-foreground">
                <th className="py-2 font-semibold">Ngày</th>
                <th className="py-2 font-semibold">Loại</th>
                <th className="py-2 text-right font-semibold">Sau VAT</th>
                <th className="py-2 text-right font-semibold">Phí</th>
                <th className="py-2 text-right font-semibold">Ban tổ chức nhận</th>
              </tr>
            </thead>
            <tbody>
              {payout.items.map((item) => (
                <tr key={item.id} className="border-t border-foreground/10">
                  <td className="py-2">{formatDateTime(item.created_at)}</td>
                  <td className="py-2">{item.category === "TICKET" ? "Vé" : "Merch"}</td>
                  <td className="py-2 text-right">{formatVnd(vnd(item.net_vnd))}</td>
                  <td className="py-2 text-right">{formatVnd(vnd(item.platform_fee_vnd))}</td>
                  <td className="py-2 text-right font-bold">
                    {formatVnd(vnd(item.organizer_share_vnd))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </>
  );
}
