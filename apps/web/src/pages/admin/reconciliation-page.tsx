import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Badge, EmptyState, Panel } from "@/components/ui/panel";
import { formatDateTime, formatVnd } from "@/lib/catalog/format";
import {
  financeErrorCode,
  financeErrorMessage,
  useClawbacks,
  useFinanceOverview,
  useRecordSettlement,
  useSettleClawback,
  useSettlements,
  vnd,
  type Clawback,
  type SettlementInput,
} from "@/lib/finance/payouts";
import { useGatewayInfo } from "@/lib/money-flow-demo";
import { TextField } from "../organizer/wizard/form-parts";
import { AdminPage } from "./admin-layout";
import {
  FinanceDiscrepancies,
  GatewayReconciliation,
  OpenPaymentDiscrepancies,
} from "./gateway-reconciliation";

// Đối soát (T-406): ghi nhận tiền cổng thanh toán đã về ngân hàng sàn, và thu công nợ từ ban tổ chức
// (hoàn tiền phát sinh sau khi đã quyết toán). Số tiền nhập là số nguyên VND dương.

const AMOUNT_RE = /^[1-9]\d{0,17}$/;
const FEE_RE = /^(0|[1-9]\d{0,17})$/;
const MIN_REFERENCE = 3;

/**
 * Số tiền nhập tay: chỉ chấp nhận chữ số, cho phép khoảng trắng. Dấu `.`/`,` bị từ chối thay vì âm
 * thầm bỏ đi (nếu bỏ thì "1,5" thành 15, sai gấp 10 lần). Trả null khi không hợp lệ.
 */
const VN_OFFSET_MS = 7 * 3600_000;
/** Lệch đồng hồ trình duyệt/server: lùi một chút để `period_end` không bị coi là tương lai. */
const CLOCK_SKEW_MS = 60_000;

/** Ngày hôm nay theo giờ Việt Nam (YYYY-MM-DD), dùng làm `max` của ô chọn ngày cuối kỳ. */
export function todayInVietnam(now: Date = new Date()): string {
  return new Date(now.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Cuối kỳ đối soát = hết ngày đã chọn (giờ VN), nhưng không vượt quá hiện tại: chọn hôm nay thì
 * 23:59:59 còn ở tương lai và finance trả INVALID_PERIOD (period_end không được ở tương lai).
 */
export function periodEndIso(day: string, now: Date = new Date()): string {
  const endOfDay = new Date(`${day}T23:59:59+07:00`).getTime();
  return new Date(Math.min(endOfDay, now.getTime() - CLOCK_SKEW_MS)).toISOString();
}

export function parseVndInput(value: string): string | null {
  const compact = value.replace(/\s+/g, "");
  return AMOUNT_RE.test(compact) ? compact : null;
}

const AMOUNT_ERROR = "Số tiền là số nguyên VND lớn hơn 0, chỉ gồm chữ số (không dùng dấu . hoặc ,)";
const REFERENCE_ERROR = `Mã giao dịch ngân hàng tối thiểu ${MIN_REFERENCE} ký tự`;

const TABS = [
  ["bank", "Tiền về ngân hàng"],
  ["gateway", "Đối soát cổng thanh toán"],
  ["discrepancies", "Chênh lệch"],
] as const;
type Tab = (typeof TABS)[number][0];

export function AdminReconciliationPage() {
  const [tab, setTab] = useState<Tab>("bank");
  return (
    <AdminPage
      title="Đối"
      emphasis="soát"
      description="Khớp tiền cổng thanh toán chuyển về ngân hàng sàn, đối soát giao dịch với cổng, và thu lại công nợ từ ban tổ chức."
    >
      <div role="tablist" aria-label="Đối soát" className="flex flex-wrap gap-2">
        {TABS.map(([id, label]) => (
          <Button
            key={id}
            type="button"
            role="tab"
            size="sm"
            variant={tab === id ? "default" : "outline"}
            aria-selected={tab === id}
            onClick={() => setTab(id)}
          >
            {label}
          </Button>
        ))}
      </div>
      <div role="tabpanel" className="flex flex-col gap-6">
        {tab === "bank" ? (
          <>
            <Settlements />
            <Clawbacks />
          </>
        ) : tab === "gateway" ? (
          <GatewayReconciliation />
        ) : (
          <>
            <OpenPaymentDiscrepancies />
            <FinanceDiscrepancies />
          </>
        )}
      </div>
    </AdminPage>
  );
}

const PROVIDERS: SettlementInput["provider"][] = ["VNPAY", "MOMO", "MOCK"];

function Settlements() {
  const list = useSettlements();
  const overview = useFinanceOverview();
  const record = useRecordSettlement();
  const rows = list.data?.pages.flatMap((page) => page.items) ?? [];
  const receivable = vnd(overview.data?.ledger.provider_receivable_vnd);
  // Mặc định theo chế độ cổng của payment-service (ADR-0035); người dùng đã chọn thì giữ lựa chọn đó.
  const gateway = useGatewayInfo();
  const [chosen, setProvider] = useState<SettlementInput["provider"]>();
  const provider = chosen ?? (gateway.data?.mode === "mock" ? "MOCK" : "VNPAY");
  // Chưa biết chế độ cổng thì chưa cho ghi, tránh ghi nhầm cổng mặc định.
  const providerUnknown = chosen === undefined && gateway.isPending;
  const [amount, setAmount] = useState("");
  const [fee, setFee] = useState("");
  const [reference, setReference] = useState("");
  const [periodEnd, setPeriodEnd] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (providerUnknown) return;
    const parsed = parseVndInput(amount);
    const found: Record<string, string> = {};
    if (!parsed) found.amount = AMOUNT_ERROR;
    if (fee.trim() && !FEE_RE.test(fee.replace(/\s+/g, ""))) {
      found.fee = "Phí cổng là số nguyên VND, từ 0 trở lên";
    }
    if (reference.trim().length < MIN_REFERENCE) found.reference = REFERENCE_ERROR;
    if (!periodEnd) found.periodEnd = "Chọn ngày cuối kỳ";
    setErrors(found);
    if (Object.keys(found).length > 0 || !parsed) return;
    record.mutate(
      {
        provider,
        amount_vnd: parsed,
        fee_amount_vnd: fee.replace(/\s+/g, "") || "0",
        bank_reference: reference.trim(),
        period_end: periodEndIso(periodEnd),
      },
      {
        onSuccess: () => {
          setAmount("");
          setFee("");
          setReference("");
        },
      },
    );
  };

  return (
    <Panel title="Tiền cổng thanh toán về ngân hàng sàn">
      <Prerequisites overview={overview} />
      <form noValidate onSubmit={submit} className="grid max-w-3xl gap-4 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5 text-sm font-semibold">
          Cổng thanh toán
          <select
            value={provider}
            onChange={(e) => setProvider(e.target.value as SettlementInput["provider"])}
            className="h-12 rounded-[0.75rem] border-0 border-b-4 border-input bg-field px-3 pt-1 text-base"
          >
            {PROVIDERS.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>
        <div className="flex flex-col gap-1.5">
          <TextField
            label="Số tiền (VND)"
            inputMode="numeric"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            error={errors.amount}
          />
          {receivable > 0 ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="self-start"
              onClick={() => setAmount(String(receivable))}
            >
              Điền tối đa: {formatVnd(receivable)}
            </Button>
          ) : null}
        </div>
        <TextField
          label="Phí cổng thanh toán (VND)"
          inputMode="numeric"
          value={fee}
          hint="Phí cổng bị trừ khỏi khoản chuyển về. Để trống nếu không có."
          onChange={(e) => setFee(e.target.value)}
          error={errors.fee}
        />
        <TextField
          label="Mã giao dịch ngân hàng"
          value={reference}
          maxLength={120}
          onChange={(e) => setReference(e.target.value)}
          error={errors.reference}
        />
        <TextField
          label="Cuối kỳ đối soát"
          type="date"
          max={todayInVietnam()}
          value={periodEnd}
          onChange={(e) => setPeriodEnd(e.target.value)}
          error={errors.periodEnd}
        />
        <div className="flex flex-col gap-3 sm:col-span-2">
          {record.isError ? (
            <Alert
              action={
                financeErrorCode(record.error) === "PLATFORM_ACCOUNT_NOT_CONFIGURED" ? (
                  <Button asChild size="sm" variant="outline">
                    <Link to="/admin/finance">Sang Tài chính</Link>
                  </Button>
                ) : undefined
              }
            >
              {financeErrorMessage(record.error)}
            </Alert>
          ) : null}
          <Button
            type="submit"
            className="self-start"
            disabled={record.isPending || providerUnknown}
          >
            {record.isPending ? "Đang ghi…" : "Ghi nhận tiền đã về"}
          </Button>
        </div>
      </form>
      {list.isError ? (
        <Alert
          action={
            <Button type="button" variant="paper" size="sm" onClick={() => void list.refetch()}>
              Thử lại
            </Button>
          }
        >
          Lỗi: chưa tải được danh sách đợt đối soát. Danh sách trống bên dưới không có nghĩa là chưa
          có đợt nào.
        </Alert>
      ) : rows.length === 0 ? (
        list.isPending ? null : (
          <EmptyState>Chưa có đợt đối soát nào.</EmptyState>
        )
      ) : (
        <ul
          aria-label="Các đợt đối soát"
          className="m-0 flex list-none flex-col divide-y divide-foreground/10 p-0"
        >
          {rows.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <span className="flex flex-col">
                <b>
                  {row.provider} · {row.bank_reference}
                </b>
                <span className="text-sm text-muted-foreground">
                  Ghi nhận {formatDateTime(row.created_at)} · tới {formatDateTime(row.period_end)}
                  {vnd(row.fee_amount_vnd) > 0
                    ? ` · phí cổng ${formatVnd(vnd(row.fee_amount_vnd))}`
                    : ""}
                </span>
              </span>
              <b className="tabular-nums">{formatVnd(vnd(row.amount_vnd))}</b>
            </li>
          ))}
        </ul>
      )}
      <LoadMore query={list} />
    </Panel>
  );
}

/** Nút "Xem thêm" cho danh sách phân trang theo con trỏ. */
function LoadMore({
  query,
}: {
  query: { hasNextPage: boolean; isFetchingNextPage: boolean; fetchNextPage: () => unknown };
}) {
  if (!query.hasNextPage) return null;
  return (
    <Button
      type="button"
      variant="outline"
      className="self-center"
      disabled={query.isFetchingNextPage}
      onClick={() => void query.fetchNextPage()}
    >
      {query.isFetchingNextPage ? "Đang tải…" : "Xem thêm"}
    </Button>
  );
}

/** Điều kiện trước khi ghi nhận tiền về: tài khoản sàn, khóa mã hóa, công nợ phải thu, quỹ sàn. */
function Prerequisites({ overview }: { overview: ReturnType<typeof useFinanceOverview> }) {
  if (overview.isPending) return null;
  if (overview.isError || !overview.data) {
    return (
      <Alert tone="warning">
        Chưa tải được tình trạng quỹ sàn nên chưa kiểm tra được điều kiện ghi nhận. Bạn vẫn có thể
        ghi nhận, máy chủ sẽ kiểm tra lại.
      </Alert>
    );
  }
  const { config, platform_account: account, ledger } = overview.data;
  const receivable = vnd(ledger.provider_receivable_vnd);
  return (
    <div className="flex flex-col gap-3">
      {!config.bank_encryption_configured ? (
        <Alert tone="warning" title="Máy chủ chưa cấu hình khóa mã hóa số tài khoản">
          Việc lưu tài khoản ngân hàng sẽ báo lỗi cho tới khi quản trị hệ thống đặt
          FINANCE_BANK_ENCRYPTION_KEYS.
        </Alert>
      ) : null}
      <ul
        aria-label="Điều kiện ghi nhận tiền về"
        className="m-0 flex list-none flex-col gap-1.5 p-0 text-sm"
      >
        <li>
          {account ? "✓" : "✗"} Tài khoản ngân hàng của sàn:{" "}
          {account ? (
            <b>{account.account_number_masked}</b>
          ) : (
            <>
              <b>chưa cấu hình</b>.{" "}
              <Link to="/admin/finance" className="font-bold text-link">
                Cấu hình ở mục Tài chính
              </Link>
            </>
          )}
        </li>
        <li>
          {receivable > 0 ? "✓" : "✗"} Công nợ phải thu từ cổng thanh toán:{" "}
          <b className="tabular-nums">{formatVnd(receivable)}</b>
          {receivable > 0
            ? " (số tiền ghi nhận tối đa)"
            : ": không còn khoản nào chờ về, máy chủ sẽ từ chối ghi nhận thêm"}
        </li>
        <li>
          Quỹ sàn hiện có:{" "}
          <b className="tabular-nums">{formatVnd(vnd(ledger.platform_cash_vnd))}</b>
        </li>
      </ul>
    </div>
  );
}

const CLAWBACK_LABELS: Record<Clawback["status"], string> = {
  OPEN: "Còn nợ",
  PARTIALLY_SETTLED: "Đã trả một phần",
  SETTLED: "Đã trả đủ",
};

function Clawbacks() {
  const list = useClawbacks();
  const rows = list.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <Panel
      title="Công nợ thu hồi từ ban tổ chức"
      description="Phát sinh khi hoàn tiền một đơn đã được quyết toán. Được trừ vào đợt quyết toán sau, hoặc ban tổ chức chuyển trả trực tiếp."
    >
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
          Lỗi: chưa tải được danh sách công nợ. Danh sách trống không có nghĩa là không có công nợ.
        </Alert>
      ) : rows.length === 0 ? (
        <EmptyState>Không có công nợ nào.</EmptyState>
      ) : (
        <ul aria-label="Công nợ thu hồi" className="m-0 flex list-none flex-col gap-3 p-0">
          {rows.map((row) => (
            <ClawbackRow key={`${row.id}:${row.version}`} clawback={row} />
          ))}
        </ul>
      )}
      <LoadMore query={list} />
    </Panel>
  );
}

function ClawbackRow({ clawback }: { clawback: Clawback }) {
  const settle = useSettleClawback();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(clawback.available_to_settle_vnd);
  const [reference, setReference] = useState("");
  const [error, setError] = useState<string>();
  const available = vnd(clawback.available_to_settle_vnd);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = parseVndInput(amount);
    if (!value || Number(value) > available) {
      setError(`Số tiền từ 1 tới ${formatVnd(available)}, chỉ gồm chữ số`);
      return;
    }
    if (reference.trim().length < MIN_REFERENCE) {
      setError(REFERENCE_ERROR);
      return;
    }
    setError(undefined);
    settle.mutate({ id: clawback.id, amount_vnd: value, bank_reference: reference.trim() });
  };

  return (
    <li className="flex flex-col gap-3 rounded-[1rem] border border-foreground/12 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="flex flex-col">
          <b className="tabular-nums">Còn nợ {formatVnd(vnd(clawback.outstanding_vnd))}</b>
          <span className="text-sm text-muted-foreground">
            Gốc {formatVnd(vnd(clawback.amount_vnd))} · đã trả{" "}
            {formatVnd(vnd(clawback.settled_vnd))}
            {vnd(clawback.reserved_vnd) > 0
              ? ` · đang trừ vào quyết toán ${formatVnd(vnd(clawback.reserved_vnd))}`
              : ""}
          </span>
        </span>
        <span className="flex items-center gap-2">
          <Badge tone={clawback.status === "SETTLED" ? "positive" : "neutral"}>
            {CLAWBACK_LABELS[clawback.status]}
          </Badge>
          {available > 0 && !open ? (
            <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>
              Ghi nhận đã trả
            </Button>
          ) : null}
        </span>
      </div>
      {open ? (
        <form noValidate onSubmit={submit} className="grid max-w-2xl gap-3 sm:grid-cols-2">
          <TextField
            label="Số tiền (VND)"
            inputMode="numeric"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <TextField
            label="Mã giao dịch ngân hàng"
            value={reference}
            maxLength={120}
            onChange={(e) => setReference(e.target.value)}
          />
          <div className="flex flex-col gap-3 sm:col-span-2">
            {error ? <Alert>{error}</Alert> : null}
            {settle.isError ? <Alert>{financeErrorMessage(settle.error)}</Alert> : null}
            <div className="flex gap-2">
              <Button type="submit" size="sm" disabled={settle.isPending}>
                {settle.isPending ? "Đang ghi…" : "Ghi nhận"}
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
                Hủy
              </Button>
            </div>
          </div>
        </form>
      ) : null}
    </li>
  );
}
