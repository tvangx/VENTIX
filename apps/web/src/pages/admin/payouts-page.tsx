import { useState, type FormEvent } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { Check, ChevronLeft, ChevronRight, Copy, Eye } from "lucide-react";
import { PayoutBreakdown, PayoutStatusBadge } from "@/components/finance/payout-breakdown";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { EmptyState, Panel } from "@/components/ui/panel";
import { formatDateTime, formatVnd } from "@/lib/catalog/format";
import {
  financeErrorCode,
  financeErrorMessage,
  PAYOUT_STATUS_LABELS,
  PAYOUT_STATUSES,
  useAdminPayout,
  useAdminPayouts,
  usePayoutAction,
  useRevealBankDetails,
  vnd,
  type PayoutAction,
  type PayoutDetail,
  type PayoutStatus,
} from "@/lib/finance/payouts";
import { TextField } from "../organizer/wizard/form-parts";
import { AdminPage, QueryState } from "./admin-layout";

// Quyết toán phía Admin (T-406): danh sách mọi đợt theo trạng thái, chi tiết và các thao tác theo
// state machine: chờ duyệt → duyệt / từ chối / tạm giữ; đã duyệt → xác nhận chuyển khoản / tạm giữ;
// tạm giữ → gỡ; chưa chi thì hủy được. Mọi thao tác ghi nhật ký ở finance.

function isStatus(value: string | null): value is PayoutStatus {
  return value !== null && (PAYOUT_STATUSES as string[]).includes(value);
}

export function AdminPayoutsPage() {
  const [params, setParams] = useSearchParams();
  const raw = params.get("status");
  const status = isStatus(raw) ? raw : "";
  const payouts = useAdminPayouts(status);
  const rows = payouts.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <AdminPage
      title="Quyết"
      emphasis="toán"
      description="Duyệt và chi trả doanh thu cho ban tổ chức."
    >
      <label className="flex w-fit flex-col gap-1.5 text-sm font-semibold">
        Trạng thái
        <select
          value={status}
          onChange={(e) =>
            setParams(e.target.value ? { status: e.target.value } : {}, { replace: true })
          }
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
      {payouts.isPending ? (
        <p role="status" className="m-0">
          Đang tải…
        </p>
      ) : payouts.isError ? (
        <Alert>Lỗi: chưa tải được danh sách quyết toán.</Alert>
      ) : rows.length === 0 ? (
        <EmptyState>Không có đợt quyết toán nào.</EmptyState>
      ) : (
        <ul
          aria-label="Các đợt quyết toán"
          className="m-0 flex list-none flex-col divide-y divide-foreground/10 overflow-hidden rounded-[1.125rem] border border-foreground/12 bg-card p-0 text-card-foreground"
        >
          {rows.map((payout) => (
            <li key={payout.id}>
              <Link
                to={`/admin/payouts/${payout.id}`}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 px-4 py-3.5 text-foreground no-underline outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/60 focus-visible:ring-inset lg:grid-cols-[minmax(0,1fr)_12rem_14rem_auto]"
              >
                <span className="flex min-w-0 flex-col">
                  <b className="truncate">{payout.event_title ?? "Sự kiện chưa rõ tên"}</b>
                  <span className="text-sm text-muted-foreground">
                    {payout.bank_snapshot.account_holder_name} · {formatDateTime(payout.created_at)}{" "}
                    · {payout.record_count} đơn
                  </span>
                </span>
                <ChevronRight
                  aria-hidden="true"
                  className="size-5 text-muted-foreground lg:order-last"
                />
                <b className="tabular-nums">{formatVnd(vnd(payout.payout_amount_vnd))}</b>
                <span>
                  <PayoutStatusBadge status={payout.status} />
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
    </AdminPage>
  );
}

export function AdminPayoutDetailPage() {
  const { id = "" } = useParams();
  const payout = useAdminPayout(id);
  return (
    <AdminPage title="Đợt" emphasis="quyết toán">
      <Link
        to="/admin/payouts"
        className="inline-flex w-fit items-center gap-1 rounded-full text-[0.9375rem] font-bold text-link no-underline outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/60"
      >
        <ChevronLeft aria-hidden="true" className="size-4" />
        Danh sách quyết toán
      </Link>
      <QueryState query={payout}>
        {(data) => (
          <>
            <Actions key={`${data.id}:${data.version}`} payout={data} />
            <BankDetails payout={data} />
            <PayoutBreakdown payout={data} />
          </>
        )}
      </QueryState>
    </AdminPage>
  );
}

/** Thao tác được phép theo trạng thái hiện tại. */
const ALLOWED: Record<PayoutStatus, PayoutAction[]> = {
  PENDING_APPROVAL: ["approve", "reject", "hold", "cancel"],
  APPROVED: ["pay", "hold", "cancel"],
  ON_HOLD: ["release-hold", "cancel"],
  PAID: [],
  REJECTED: [],
  CANCELLED: [],
};

const ACTION_LABELS: Record<PayoutAction, string> = {
  approve: "Duyệt",
  pay: "Xác nhận đã chuyển khoản",
  "release-hold": "Gỡ tạm giữ",
  hold: "Tạm giữ",
  reject: "Từ chối",
  cancel: "Hủy đợt",
};

/** Thao tác cần lý do (ghi vào đợt và nhật ký). */
const NEEDS_REASON: PayoutAction[] = ["reject", "hold", "cancel"];

function Actions({ payout }: { payout: PayoutDetail }) {
  const act = usePayoutAction();
  const allowed = ALLOWED[payout.status];
  const [action, setAction] = useState<PayoutAction | null>(null);
  const [reason, setReason] = useState("");
  const [reference, setReference] = useState("");
  const [mode, setMode] = useState<"MANUAL_BANK" | "DEMO_SIMULATED">("MANUAL_BANK");
  const [error, setError] = useState<string>();

  if (allowed.length === 0) return null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!action) return;
    if (NEEDS_REASON.includes(action) && !reason.trim()) {
      setError("Nhập lý do");
      return;
    }
    if (action === "pay" && mode === "MANUAL_BANK" && !reference.trim()) {
      setError("Nhập mã giao dịch ngân hàng");
      return;
    }
    setError(undefined);
    act.mutate({
      id: payout.id,
      action,
      reason: reason.trim(),
      note: action === "approve" || action === "release-hold" ? reason.trim() : undefined,
      transfer_mode: mode,
      bank_reference: reference.trim(),
    });
  };

  return (
    <Panel title="Xử lý" description={`Trạng thái: ${PAYOUT_STATUS_LABELS[payout.status]}`}>
      <div role="group" aria-label="Thao tác" className="flex flex-wrap gap-2">
        {allowed.map((a) => (
          <Button
            key={a}
            type="button"
            size="sm"
            variant={
              a === action ? "default" : a === "reject" || a === "cancel" ? "outline" : "secondary"
            }
            aria-pressed={a === action}
            onClick={() => {
              setAction(a);
              setError(undefined);
            }}
          >
            {ACTION_LABELS[a]}
          </Button>
        ))}
      </div>
      {action ? (
        <form noValidate onSubmit={submit} className="flex max-w-xl flex-col gap-4">
          {action === "pay" ? (
            <>
              <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
                <legend className="mb-2 text-sm font-semibold">Cách chuyển</legend>
                <label className="flex items-center gap-2">
                  <input
                    type="radio"
                    checked={mode === "MANUAL_BANK"}
                    onChange={() => setMode("MANUAL_BANK")}
                  />
                  Đã chuyển khoản thủ công qua ngân hàng
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="radio"
                    checked={mode === "DEMO_SIMULATED"}
                    onChange={() => setMode("DEMO_SIMULATED")}
                  />
                  Giả lập (chỉ cho bản demo)
                </label>
              </fieldset>
              <TextField
                label="Mã giao dịch ngân hàng"
                value={reference}
                maxLength={120}
                onChange={(e) => setReference(e.target.value)}
                error={error}
              />
            </>
          ) : (
            <TextField
              label={NEEDS_REASON.includes(action) ? "Lý do" : "Ghi chú (không bắt buộc)"}
              value={reason}
              maxLength={500}
              onChange={(e) => setReason(e.target.value)}
              error={error}
            />
          )}
          {act.isError ? (
            <Alert
              action={
                financeErrorCode(act.error) === "INSUFFICIENT_PLATFORM_CASH" ? (
                  <Button asChild size="sm" variant="outline">
                    <Link to="/admin/reconciliation">Sang Đối soát</Link>
                  </Button>
                ) : undefined
              }
            >
              {financeErrorMessage(act.error)}
            </Alert>
          ) : null}
          <Button
            type="submit"
            className="self-start"
            variant={action === "reject" || action === "cancel" ? "destructive" : "default"}
            disabled={act.isPending}
          >
            {act.isPending ? "Đang lưu…" : ACTION_LABELS[action]}
          </Button>
        </form>
      ) : null}
    </Panel>
  );
}

/** Số tài khoản đầy đủ chỉ hiện khi Admin bấm xem (để chuyển khoản); mỗi lần xem đều ghi nhật ký. */
function BankDetails({ payout }: { payout: PayoutDetail }) {
  const reveal = useRevealBankDetails();
  if (
    payout.status !== "APPROVED" &&
    payout.status !== "ON_HOLD" &&
    payout.status !== "PENDING_APPROVAL"
  ) {
    return null;
  }
  return (
    <Panel title="Số tài khoản thụ hưởng" description="Lần xem được ghi vào nhật ký quản trị.">
      {reveal.data ? (
        <div className="flex flex-col gap-1 rounded-[1rem] border border-foreground/12 bg-field px-4 py-3">
          <span className="flex flex-wrap items-center gap-3">
            <b className="font-mono text-xl tracking-wider">{reveal.data.account_number}</b>
            <CopyButton text={reveal.data.account_number} />
          </span>
          <span>
            {reveal.data.account_holder_name} · {reveal.data.bank_name} ({reveal.data.bank_code})
          </span>
          <span className="text-sm text-muted-foreground">
            Số tiền cần chuyển: <b>{formatVnd(vnd(reveal.data.payout_amount_vnd))}</b>
          </span>
        </div>
      ) : (
        <Button
          type="button"
          variant="outline"
          className="self-start"
          disabled={reveal.isPending}
          onClick={() => reveal.mutate(payout.id)}
        >
          <Eye aria-hidden="true" />
          Xem số tài khoản đầy đủ
        </Button>
      )}
      {reveal.isError ? <Alert>{financeErrorMessage(reveal.error)}</Alert> : null}
    </Panel>
  );
}

/** Sao chép số tài khoản để dán vào ứng dụng ngân hàng (không lưu vào storage của trình duyệt). */
function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => setCopied(true));
      }}
    >
      {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      {copied ? "Đã sao chép" : "Sao chép"}
    </Button>
  );
}
