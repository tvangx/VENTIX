import { useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { Check, Copy, Eye } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Badge, EmptyState } from "@/components/ui/panel";
import { formatDateTime, formatVnd } from "@/lib/catalog/format";
import { financeErrorCode, financeErrorMessage, vnd } from "@/lib/finance/payouts";
import {
  allowedActions,
  REASON_LABELS,
  RESALE_PAYOUT_STATUS_LABELS,
  RESALE_PAYOUT_STATUSES,
  RESOLUTION_LABELS,
  useAdminResalePayouts,
  useResalePayoutAction,
  useRevealResaleBank,
  type ResalePayout,
  type ResalePayoutAction,
  type ResalePayoutStatus,
  type ResolutionFilter,
} from "@/lib/finance/resale-payouts";
import { TextField } from "../organizer/wizard/form-parts";
import { AdminPage } from "./admin-layout";
import { Link } from "react-router-dom";

// Payout cho người bán resale (ADR-0025): duyệt → xem tài khoản → chuyển khoản thủ công → xác nhận;
// tạm giữ / tiếp tục / từ chối; payout bị từ chối thì trả lại người bán hoặc sung công (đúng một lần).

const MIN_REFERENCE = 3;
const MIN_REASON = 3;

const RESOLUTION_FILTERS: { value: ResolutionFilter; label: string }[] = [
  { value: "UNRESOLVED", label: "Từ chối, chưa xử lý quỹ" },
  { value: "RETURN_APPROVED", label: "Đã duyệt trả lại" },
  { value: "RETURNED", label: "Đã trả lại" },
  { value: "FORFEITED", label: "Đã sung công" },
];

const ACTION_LABELS: Record<ResalePayoutAction, string> = {
  approve: "Duyệt",
  hold: "Tạm giữ",
  resume: "Tiếp tục xử lý",
  reject: "Từ chối",
  pay: "Xác nhận đã chuyển khoản",
  return: "Duyệt trả lại người bán",
  forfeit: "Sung công",
  "return-pay": "Xác nhận đã trả lại",
};

const ACTION_HINTS: Partial<Record<ResalePayoutAction, string>> = {
  approve:
    "Chụp lại tài khoản hiện tại của người bán. Người bán chưa có tài khoản thì không duyệt được.",
  hold: "Tạm dừng để kiểm tra; người bán sẽ nhận thông báo (không kèm lý do).",
  resume: "Đưa khoản về đúng trạng thái trước khi tạm giữ.",
  reject:
    "Từ chối vĩnh viễn, không hoàn tác. Tiền chuyển sang quỹ chờ xử lý để trả lại người bán hoặc sung công.",
  pay: "Chỉ xác nhận sau khi đã chuyển khoản thật. Cần quỹ sàn đủ tiền và mã giao dịch chưa dùng.",
  return:
    "Dùng tài khoản hiện tại của người bán; chưa ghi sổ cho tới khi bạn xác nhận đã chuyển khoản.",
  forfeit:
    "Tiền thành thu nhập khác của sàn, không hoàn tác. Cần cơ sở trong điều khoản dịch vụ; ghi rõ lý do.",
  "return-pay": "Chỉ xác nhận sau khi đã chuyển khoản thật cho người bán.",
};

const NEEDS_REASON: ResalePayoutAction[] = ["hold", "reject", "forfeit"];
const NEEDS_REFERENCE: ResalePayoutAction[] = ["pay", "return-pay"];

function isStatus(value: string | null): value is ResalePayoutStatus {
  return value !== null && (RESALE_PAYOUT_STATUSES as string[]).includes(value);
}
function isResolution(value: string | null): value is ResolutionFilter {
  return RESOLUTION_FILTERS.some((f) => f.value === value);
}

export function AdminResalePayoutsPage() {
  const [params, setParams] = useSearchParams();
  const rawStatus = params.get("status");
  const rawResolution = params.get("resolution");
  const status = isStatus(rawStatus) ? rawStatus : "";
  const resolution = isResolution(rawResolution) ? rawResolution : "";
  const list = useAdminResalePayouts(status, resolution);
  const rows = list.data?.pages.flatMap((page) => page.items) ?? [];
  const setFilter = (key: "status" | "resolution", value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const selectClass =
    "h-11 min-w-[14rem] rounded-full border-2 border-foreground/15 bg-card px-4 text-base font-semibold";
  return (
    <AdminPage
      title="Payout"
      emphasis="resale"
      description="Duyệt và chuyển tiền cho người bán vé resale, xử lý các khoản bị từ chối."
    >
      <div className="flex flex-wrap items-end gap-4">
        <label className="flex flex-col gap-1.5 text-sm font-semibold">
          Trạng thái
          <select
            value={status}
            onChange={(e) => setFilter("status", e.target.value)}
            className={selectClass}
          >
            <option value="">Mọi trạng thái</option>
            {RESALE_PAYOUT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {RESALE_PAYOUT_STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-semibold">
          Xử lý quỹ bị từ chối
          <select
            value={resolution}
            onChange={(e) => setFilter("resolution", e.target.value)}
            className={selectClass}
          >
            <option value="">Tất cả</option>
            {RESOLUTION_FILTERS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {list.isPending ? (
        <p role="status" className="m-0">
          Đang tải…
        </p>
      ) : list.isError && rows.length === 0 ? (
        <Alert
          action={
            <Button type="button" variant="paper" size="sm" onClick={() => void list.refetch()}>
              Thử lại
            </Button>
          }
        >
          {financeErrorMessage(list.error)} Danh sách trống không có nghĩa là chưa có payout nào.
        </Alert>
      ) : rows.length === 0 ? (
        <EmptyState>Không có payout resale nào.</EmptyState>
      ) : (
        <ul aria-label="Payout resale" className="m-0 flex list-none flex-col gap-3 p-0">
          {rows.map((row) => (
            <PayoutCard key={`${row.id}:${row.version}`} payout={row} />
          ))}
        </ul>
      )}
      {list.hasNextPage ? (
        <Button
          type="button"
          variant="outline"
          className="self-center"
          disabled={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          Xem thêm
        </Button>
      ) : null}
    </AdminPage>
  );
}

function statusLabel(payout: ResalePayout) {
  if (payout.status === "REJECTED" && payout.unclaimed_resolution) {
    return `Từ chối · ${RESOLUTION_LABELS[payout.unclaimed_resolution]}`;
  }
  if (payout.status === "REJECTED") return "Từ chối · chờ xử lý quỹ";
  return RESALE_PAYOUT_STATUS_LABELS[payout.status];
}

function PayoutCard({ payout }: { payout: ResalePayout }) {
  const act = useResalePayoutAction();
  const reveal = useRevealResaleBank();
  const actions = allowedActions(payout);
  const [action, setAction] = useState<ResalePayoutAction | null>(null);
  const [reason, setReason] = useState("");
  const [reference, setReference] = useState("");
  const [error, setError] = useState<string>();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!action) return;
    if (NEEDS_REASON.includes(action) && reason.trim().length < MIN_REASON) {
      setError(`Nhập lý do (ít nhất ${MIN_REASON} ký tự)`);
      return;
    }
    if (NEEDS_REFERENCE.includes(action) && reference.trim().length < MIN_REFERENCE) {
      setError(`Mã giao dịch ngân hàng tối thiểu ${MIN_REFERENCE} ký tự`);
      return;
    }
    setError(undefined);
    act.mutate({
      id: payout.id,
      action,
      reason: reason.trim(),
      bank_reference: reference.trim(),
    });
  };

  const code = act.isError ? financeErrorCode(act.error) : "";

  return (
    <li className="flex flex-col gap-3 rounded-[1rem] border border-foreground/12 bg-card p-4 text-card-foreground">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <span className="flex flex-col">
          <b className="text-lg tabular-nums">{formatVnd(vnd(payout.payout_amount_vnd))}</b>
          <span className="text-sm text-muted-foreground">
            Giá bán {formatVnd(vnd(payout.gross_amount_vnd))} − phí{" "}
            {formatVnd(vnd(payout.platform_fee_vnd))} · {REASON_LABELS[payout.reason]} ·{" "}
            {formatDateTime(payout.created_at)}
          </span>
          <span className="text-sm text-muted-foreground">
            Người bán {payout.seller_id.slice(0, 8)} · đơn {payout.resale_order_id.slice(0, 8)}
          </span>
        </span>
        <Badge
          tone={
            payout.status === "PAID"
              ? "positive"
              : payout.status === "REJECTED" || payout.status === "ON_HOLD"
                ? "strong"
                : "neutral"
          }
        >
          {statusLabel(payout)}
        </Badge>
      </div>
      {payout.status === "ON_HOLD" && payout.hold_reason ? (
        <p className="m-0 text-sm">
          Lý do tạm giữ: <b>{payout.hold_reason}</b>
        </p>
      ) : null}
      {payout.status === "REJECTED" && payout.reject_reason ? (
        <p className="m-0 text-sm">
          Lý do từ chối: <b>{payout.reject_reason}</b>
          {payout.resolution_note ? ` · ghi chú xử lý: ${payout.resolution_note}` : ""}
        </p>
      ) : null}
      {payout.status === "PAID" ? (
        <p className="m-0 text-sm text-muted-foreground">
          Mã giao dịch {payout.bank_reference ?? "—"}
          {payout.paid_at ? ` · ${formatDateTime(payout.paid_at)}` : ""}
        </p>
      ) : null}
      {payout.bank ? (
        <div className="flex flex-col gap-2">
          <span className="text-sm">
            {payout.bank.account_holder_name} · {payout.bank.bank_name} ({payout.bank.bank_code}) ·
            ****{payout.bank.account_number_last4}
          </span>
          {payout.status !== "PAID" && payout.unclaimed_resolution !== "RETURNED" ? (
            reveal.data ? (
              <div className="flex flex-col gap-1 rounded-[1rem] border border-foreground/12 bg-field px-4 py-3">
                <span className="flex flex-wrap items-center gap-3">
                  <b className="font-mono text-xl tracking-wider">{reveal.data.account_number}</b>
                  <CopyButton text={reveal.data.account_number} />
                </span>
                <span className="text-sm text-muted-foreground">
                  Số tiền cần chuyển: <b>{formatVnd(vnd(reveal.data.payout_amount_vnd))}</b> · nội
                  dung: <b>{reveal.data.transfer_note}</b>
                </span>
              </div>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="self-start"
                disabled={reveal.isPending}
                onClick={() => reveal.mutate(payout.id)}
              >
                <Eye aria-hidden="true" />
                Xem số tài khoản đầy đủ
              </Button>
            )
          ) : null}
          {reveal.isError ? <Alert>{financeErrorMessage(reveal.error)}</Alert> : null}
        </div>
      ) : null}
      {actions.length > 0 ? (
        <div role="group" aria-label="Thao tác" className="flex flex-wrap gap-2">
          {actions.map((a) => (
            <Button
              key={a}
              type="button"
              size="sm"
              variant={
                a === action
                  ? "default"
                  : a === "reject" || a === "forfeit"
                    ? "outline"
                    : "secondary"
              }
              aria-pressed={a === action}
              onClick={() => {
                setAction(a);
                setError(undefined);
                act.reset();
              }}
            >
              {ACTION_LABELS[a]}
            </Button>
          ))}
        </div>
      ) : null}
      {action ? (
        <form
          noValidate
          onSubmit={submit}
          aria-label={`${ACTION_LABELS[action]} payout`}
          className="flex max-w-xl flex-col gap-3"
        >
          {ACTION_HINTS[action] ? <Alert tone="info">{ACTION_HINTS[action]}</Alert> : null}
          {NEEDS_REASON.includes(action) ? (
            <TextField
              label="Lý do"
              value={reason}
              maxLength={500}
              onChange={(e) => setReason(e.target.value)}
              error={error}
            />
          ) : null}
          {NEEDS_REFERENCE.includes(action) ? (
            <TextField
              label="Mã giao dịch ngân hàng"
              value={reference}
              maxLength={120}
              onChange={(e) => setReference(e.target.value)}
              error={error}
            />
          ) : null}
          {act.isError ? (
            <Alert
              action={
                code === "INSUFFICIENT_PLATFORM_CASH" ? (
                  <Button asChild size="sm" variant="outline">
                    <Link to="/admin/reconciliation">Sang Đối soát</Link>
                  </Button>
                ) : undefined
              }
            >
              {financeErrorMessage(act.error)}
            </Alert>
          ) : null}
          <div className="flex gap-2">
            <Button
              type="submit"
              size="sm"
              variant={action === "reject" || action === "forfeit" ? "destructive" : "default"}
              disabled={act.isPending}
            >
              {act.isPending ? "Đang lưu…" : `Xác nhận: ${ACTION_LABELS[action]}`}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setAction(null)}>
              Hủy
            </Button>
          </div>
        </form>
      ) : null}
    </li>
  );
}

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
