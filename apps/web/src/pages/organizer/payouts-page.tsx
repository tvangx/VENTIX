import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, Landmark } from "lucide-react";
import { BankAccountCard, BankAccountForm } from "@/components/finance/bank-account-form";
import { PayoutStatusBadge } from "@/components/finance/payout-breakdown";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Badge, EmptyState, InfoGrid, Panel } from "@/components/ui/panel";
import { formatDateTime, formatVnd } from "@/lib/catalog/format";
import { bankBody } from "@/lib/finance/bank";
import {
  CLAWBACK_STATUS_LABELS,
  financeErrorMessage,
  INELIGIBLE_REASONS,
  PAYOUT_STATUS_LABELS,
  PAYOUT_STATUSES,
  useOrgClawbacks,
  SOURCE_LABELS,
  useDeleteEventAccount,
  useEventPayoutAccount,
  useOrgPayouts,
  usePayoutAccounts,
  usePayoutSummary,
  useRequestPayout,
  useSaveDefaultAccount,
  useSaveEventAccount,
  vnd,
  type PayoutStatus,
} from "@/lib/finance/payouts";
import { ON_SALE } from "@/lib/organizer/stats";
import { QueryState } from "../admin/admin-layout";
import { EventScope } from "./event-scope";
import { useOrganizer } from "./organizer-context";

// Quyết toán của ban tổ chức (T-406): tài khoản nhận tiền mặc định, tài khoản riêng từng sự kiện,
// tóm tắt doanh thu chưa quyết toán và gửi yêu cầu, lịch sử các đợt quyết toán.

export function OrganizerPayoutsPage() {
  const { organizerId } = useOrganizer();
  return (
    <div className="flex w-full flex-col gap-12">
      <section className="flex flex-col gap-6">
        <div className="flex flex-col gap-2 border-b border-foreground/10 pb-5">
          <h1 className="m-0 text-[2.5rem] leading-[0.95] font-extrabold tracking-[-0.05em] md:text-[2.5rem]">
            Quyết <span className="font-serif font-medium text-emphasis italic">toán</span>
          </h1>
          <p className="m-0 max-w-[70ch] text-muted-foreground">
            Sau khi sự kiện kết thúc và hết thời gian chờ hoàn tiền, bạn gửi yêu cầu quyết toán.
            Admin duyệt rồi chuyển khoản phần doanh thu sau phí nền tảng vào tài khoản ngân hàng của
            bạn.
          </p>
        </div>
        <div id="tai-khoan-mac-dinh" className="scroll-mt-24">
          <DefaultAccount organizerId={organizerId} />
        </div>
      </section>

      <EventScope
        heading="h2"
        accepts={(event) => ON_SALE.includes(event.status)}
        empty="Chưa có sự kiện nào được công khai để quyết toán."
      >
        {(event) => (
          <>
            <EventSummary organizerId={organizerId} eventId={event.id} />
            <EventAccount organizerId={organizerId} eventId={event.id} />
          </>
        )}
      </EventScope>

      <PayoutHistory organizerId={organizerId} />
      <OrgClawbacks organizerId={organizerId} />
    </div>
  );
}

/** Công nợ thu hồi: đơn hoàn tiền sau khi đã quyết toán, trừ dần vào đợt sau. */
function OrgClawbacks({ organizerId }: { organizerId: string }) {
  const clawbacks = useOrgClawbacks(organizerId);
  const rows = clawbacks.data?.items ?? [];
  if (clawbacks.isPending || rows.length === 0) return null;
  return (
    <Panel
      title="Công nợ thu hồi"
      description="Phát sinh khi một đơn được hoàn tiền sau khi đã quyết toán. Số còn nợ được trừ vào đợt quyết toán sau."
    >
      <ul
        aria-label="Công nợ thu hồi"
        className="m-0 flex list-none flex-col divide-y divide-foreground/10 p-0"
      >
        {rows.map((row) => (
          <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <span className="flex flex-col">
              <b className="tabular-nums">Còn nợ {formatVnd(vnd(row.outstanding_vnd))}</b>
              <span className="text-sm text-muted-foreground">
                Gốc {formatVnd(vnd(row.amount_vnd))} · đã trả {formatVnd(vnd(row.settled_vnd))} ·{" "}
                {formatDateTime(row.created_at)}
              </span>
            </span>
            <Badge tone={row.status === "SETTLED" ? "positive" : "neutral"}>
              {CLAWBACK_STATUS_LABELS[row.status]}
            </Badge>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function DefaultAccount({ organizerId }: { organizerId: string }) {
  const accounts = usePayoutAccounts(organizerId);
  const save = useSaveDefaultAccount(organizerId);
  const [editing, setEditing] = useState(false);
  return (
    <Panel
      title="Tài khoản nhận tiền mặc định"
      description="Dùng cho mọi sự kiện, trừ sự kiện có tài khoản riêng."
    >
      <QueryState query={accounts}>
        {({ default_account: account }) =>
          account && !editing ? (
            <div className="flex flex-col items-start gap-3">
              <BankAccountCard account={account} />
              <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>
                Đổi tài khoản
              </Button>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {!account ? (
                <Alert tone="warning">
                  Chưa có tài khoản nhận tiền. Cần có tài khoản thì mới gửi được yêu cầu quyết toán.
                </Alert>
              ) : null}
              <BankAccountForm
                submitLabel="Lưu tài khoản mặc định"
                pending={save.isPending}
                onCancel={account ? () => setEditing(false) : undefined}
                onSubmit={(fields) =>
                  save.mutate(bankBody(fields), { onSuccess: () => setEditing(false) })
                }
              />
              {save.isError ? <Alert>{financeErrorMessage(save.error)}</Alert> : null}
            </div>
          )
        }
      </QueryState>
    </Panel>
  );
}

function EventSummary({ organizerId, eventId }: { organizerId: string; eventId: string }) {
  const summary = usePayoutSummary(organizerId, eventId);
  const request = useRequestPayout(organizerId, eventId);
  const [note, setNote] = useState("");
  return (
    <Panel
      title="Doanh thu chưa quyết toán"
      description="Tính trên các đơn đã thanh toán, chưa hoàn tiền."
    >
      <QueryState query={summary}>
        {(s) => {
          const u = s.unsettled;
          return (
            <div className="flex flex-col gap-5">
              <InfoGrid
                columns={4}
                items={[
                  ["Doanh thu (gồm VAT)", formatVnd(vnd(u.gross_vnd))],
                  ["Sau VAT", formatVnd(vnd(u.net_vnd))],
                  [
                    `Phí nền tảng (${Math.round(u.platform_fee_rate * 1000) / 10}%)`,
                    formatVnd(vnd(u.estimated_platform_fee_vnd)),
                  ],
                  [
                    "Bạn nhận (dự kiến)",
                    <span className="text-emphasis">
                      {formatVnd(vnd(u.estimated_organizer_share_vnd))}
                    </span>,
                  ],
                  ["Từ vé", formatVnd(vnd(u.ticket_net_vnd))],
                  ["Từ merch", formatVnd(vnd(u.merch_net_vnd))],
                  ["Đã quyết toán", formatVnd(vnd(s.total_paid_vnd))],
                  ["Đang chờ", formatVnd(vnd(s.total_pending_vnd))],
                ]}
              />
              {vnd(s.open_clawback_available_vnd) > 0 ? (
                <Alert tone="warning">
                  Có {formatVnd(vnd(s.open_clawback_available_vnd))} công nợ thu hồi (từ các đơn
                  hoàn tiền sau khi đã quyết toán) sẽ được trừ vào đợt quyết toán tới.
                </Alert>
              ) : null}
              {s.eligible_now ? (
                <form
                  className="flex max-w-xl flex-col gap-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    request.mutate(note.trim(), { onSuccess: () => setNote("") });
                  }}
                >
                  <label className="flex flex-col gap-1.5 text-sm font-semibold">
                    Ghi chú cho Admin (không bắt buộc)
                    <input
                      value={note}
                      maxLength={500}
                      onChange={(e) => setNote(e.target.value)}
                      className="h-11 rounded-[0.75rem] border-0 border-b-4 border-input bg-field px-3 pt-1 text-base outline-none focus-visible:border-link focus-visible:ring-[3px] focus-visible:ring-ring/40"
                    />
                  </label>
                  <Button type="submit" className="self-start" disabled={request.isPending}>
                    <Landmark aria-hidden="true" />
                    {request.isPending ? "Đang gửi…" : "Gửi yêu cầu quyết toán"}
                  </Button>
                  {request.isError ? <Alert>{financeErrorMessage(request.error)}</Alert> : null}
                </form>
              ) : (
                <Alert tone="info" title="Chưa gửi được yêu cầu quyết toán">
                  {s.ineligible_reason
                    ? INELIGIBLE_REASONS[s.ineligible_reason]
                    : "Chưa đủ điều kiện."}
                  {s.ineligible_reason === "HOLD_PERIOD_ACTIVE" && s.payout_eligible_at
                    ? ` Gửi được từ ${formatDateTime(s.payout_eligible_at)}.`
                    : ""}
                  {s.active_payout_id ? (
                    <>
                      {" "}
                      <Link
                        to={`/organizer/payouts/${s.active_payout_id}`}
                        className="font-bold text-link"
                      >
                        Xem đợt đang xử lý
                      </Link>
                    </>
                  ) : null}
                  {s.ineligible_reason === "NO_BANK_ACCOUNT" ? (
                    <>
                      {" "}
                      <a href="#tai-khoan-mac-dinh" className="font-bold text-link">
                        Thêm tài khoản nhận tiền
                      </a>
                    </>
                  ) : null}
                </Alert>
              )}
            </div>
          );
        }}
      </QueryState>
    </Panel>
  );
}

function EventAccount({ organizerId, eventId }: { organizerId: string; eventId: string }) {
  const resolution = useEventPayoutAccount(organizerId, eventId);
  const save = useSaveEventAccount(organizerId, eventId);
  const remove = useDeleteEventAccount(organizerId, eventId);
  const [editing, setEditing] = useState(false);
  return (
    <Panel
      title="Tài khoản nhận tiền của sự kiện"
      description="Mặc định dùng tài khoản chung; có thể đặt tài khoản riêng cho sự kiện này."
    >
      <QueryState query={resolution}>
        {(r) => (
          <div className="flex flex-col items-start gap-3">
            {r.effective_account && r.effective_source ? (
              <>
                <Badge tone={r.effective_source === "EVENT_OVERRIDE" ? "strong" : "neutral"}>
                  {SOURCE_LABELS[r.effective_source]}
                </Badge>
                <BankAccountCard account={r.effective_account} />
              </>
            ) : (
              <Alert tone="warning">Sự kiện chưa có tài khoản nhận tiền.</Alert>
            )}
            {editing ? (
              <BankAccountForm
                submitLabel="Lưu tài khoản riêng"
                pending={save.isPending}
                onCancel={() => setEditing(false)}
                onSubmit={(fields) =>
                  save.mutate(bankBody(fields), { onSuccess: () => setEditing(false) })
                }
              />
            ) : (
              <div className="flex flex-wrap gap-3">
                <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>
                  {r.event_override
                    ? "Đổi tài khoản riêng"
                    : "Dùng tài khoản riêng cho sự kiện này"}
                </Button>
                {r.event_override ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={remove.isPending}
                    onClick={() => remove.mutate(undefined)}
                  >
                    Quay về tài khoản mặc định
                  </Button>
                ) : null}
              </div>
            )}
            {save.isError || remove.isError ? (
              <Alert>{financeErrorMessage(save.error ?? remove.error)}</Alert>
            ) : null}
          </div>
        )}
      </QueryState>
    </Panel>
  );
}

function PayoutHistory({ organizerId }: { organizerId: string }) {
  const [status, setStatus] = useState<PayoutStatus | "">("");
  const payouts = useOrgPayouts(organizerId, status);
  const rows = payouts.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <section aria-labelledby="payout-history" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id="payout-history" className="m-0 text-3xl font-extrabold tracking-[-0.04em]">
          Lịch sử quyết toán
        </h2>
        <label className="flex flex-col gap-1.5 text-sm font-semibold">
          Trạng thái
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as PayoutStatus | "")}
            className="h-11 min-w-[14rem] rounded-full border-2 border-foreground/15 bg-card px-4 text-base font-semibold"
          >
            <option value="">Mọi trạng thái</option>
            {PAYOUT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {PAYOUT_STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {payouts.isPending ? (
        <p role="status" className="m-0">
          Đang tải…
        </p>
      ) : payouts.isError ? (
        <Alert>Lỗi: chưa tải được lịch sử quyết toán.</Alert>
      ) : rows.length === 0 ? (
        <EmptyState>Chưa có đợt quyết toán nào.</EmptyState>
      ) : (
        <ul
          aria-label="Các đợt quyết toán"
          className="m-0 flex list-none flex-col divide-y divide-foreground/10 overflow-hidden rounded-[1.125rem] border border-foreground/12 bg-card p-0 text-card-foreground"
        >
          {rows.map((payout) => (
            <li key={payout.id}>
              <Link
                to={`/organizer/payouts/${payout.id}`}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3.5 text-foreground no-underline outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/60 focus-visible:ring-inset"
              >
                <span className="flex flex-col">
                  <b className="tabular-nums">{formatVnd(vnd(payout.payout_amount_vnd))}</b>
                  <span className="text-sm text-muted-foreground">
                    Gửi {formatDateTime(payout.created_at)} · {payout.record_count} đơn
                    {payout.status === "PAID" && payout.bank_reference
                      ? ` · mã giao dịch ${payout.bank_reference}`
                      : ""}
                  </span>
                  {(payout.rejection_reason ?? payout.cancellation_reason ?? payout.hold_reason) ? (
                    <span className="text-sm">
                      Lý do:{" "}
                      {payout.rejection_reason ?? payout.cancellation_reason ?? payout.hold_reason}
                    </span>
                  ) : null}
                </span>
                <span className="flex items-center gap-2">
                  <PayoutStatusBadge status={payout.status} />
                  <ChevronRight aria-hidden="true" className="size-5 text-muted-foreground" />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {payouts.hasNextPage ? (
        <Button
          type="button"
          variant="outline"
          className="self-center"
          onClick={() => void payouts.fetchNextPage()}
        >
          Xem thêm
        </Button>
      ) : null}
    </section>
  );
}
