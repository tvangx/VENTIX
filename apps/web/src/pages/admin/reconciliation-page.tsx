import { useState, type FormEvent } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Badge, EmptyState, Panel } from "@/components/ui/panel";
import { formatDateTime, formatVnd } from "@/lib/catalog/format";
import {
  financeErrorMessage,
  useClawbacks,
  useRecordSettlement,
  useSettleClawback,
  useSettlements,
  vnd,
  type Clawback,
  type SettlementInput,
} from "@/lib/finance/payouts";
import { TextField } from "../organizer/wizard/form-parts";
import { AdminPage } from "./admin-layout";
import { FinanceDiscrepancies, GatewayReconciliation } from "./gateway-reconciliation";

// Đối soát (T-406): ghi nhận tiền cổng thanh toán đã về ngân hàng sàn, và thu công nợ từ ban tổ chức
// (hoàn tiền phát sinh sau khi đã quyết toán). Số tiền nhập là số nguyên VND dương.

const AMOUNT_RE = /^[1-9]\d{0,17}$/;
const FEE_RE = /^(0|[1-9]\d{0,17})$/;
const digits = (value: string) => value.replace(/[.\s,]/g, "");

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
          <FinanceDiscrepancies />
        )}
      </div>
    </AdminPage>
  );
}

const PROVIDERS: SettlementInput["provider"][] = ["VNPAY", "MOMO", "MOCK"];

function Settlements() {
  const list = useSettlements();
  const record = useRecordSettlement();
  const rows = list.data?.pages.flatMap((page) => page.items) ?? [];
  const [provider, setProvider] = useState<SettlementInput["provider"]>("VNPAY");
  const [amount, setAmount] = useState("");
  const [fee, setFee] = useState("");
  const [reference, setReference] = useState("");
  const [periodEnd, setPeriodEnd] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (!AMOUNT_RE.test(digits(amount))) found.amount = "Số tiền là số nguyên VND lớn hơn 0";
    if (fee.trim() && !FEE_RE.test(digits(fee))) {
      found.fee = "Phí cổng là số nguyên VND, từ 0 trở lên";
    }
    if (!reference.trim()) found.reference = "Nhập mã giao dịch ngân hàng";
    if (!periodEnd) found.periodEnd = "Chọn ngày cuối kỳ";
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    record.mutate(
      {
        provider,
        amount_vnd: digits(amount),
        fee_amount_vnd: digits(fee) || "0",
        bank_reference: reference.trim(),
        period_end: new Date(`${periodEnd}T23:59:59+07:00`).toISOString(),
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
        <TextField
          label="Số tiền (VND)"
          inputMode="numeric"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          error={errors.amount}
        />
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
          value={periodEnd}
          onChange={(e) => setPeriodEnd(e.target.value)}
          error={errors.periodEnd}
        />
        <div className="flex flex-col gap-3 sm:col-span-2">
          {record.isError ? <Alert>{financeErrorMessage(record.error)}</Alert> : null}
          <Button type="submit" className="self-start" disabled={record.isPending}>
            {record.isPending ? "Đang ghi…" : "Ghi nhận tiền đã về"}
          </Button>
        </div>
      </form>
      {rows.length === 0 ? (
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
    </Panel>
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
      ) : rows.length === 0 ? (
        <EmptyState>Không có công nợ nào.</EmptyState>
      ) : (
        <ul aria-label="Công nợ thu hồi" className="m-0 flex list-none flex-col gap-3 p-0">
          {rows.map((row) => (
            <ClawbackRow key={`${row.id}:${row.version}`} clawback={row} />
          ))}
        </ul>
      )}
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
    const value = digits(amount);
    if (!AMOUNT_RE.test(value) || Number(value) > available) {
      setError(`Số tiền từ 1 tới ${formatVnd(available)}`);
      return;
    }
    if (!reference.trim()) {
      setError("Nhập mã giao dịch ngân hàng");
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
