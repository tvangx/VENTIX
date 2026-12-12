import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Badge, EmptyState, Panel } from "@/components/ui/panel";
import { formatDateTime, formatVnd } from "@/lib/catalog/format";
import {
  useDemoAge,
  useDemoDecide,
  useDemoPayments,
  useDemoRecordSettlement,
  useDemoResendIpn,
  useDemoRunReconciliation,
  useDemoScenarios,
  useGatewayInfo,
  useGatewaySettings,
  useLedgerEntries,
  useSettlementReport,
  useTrialBalance,
  useUpdateGatewaySettings,
  type DemoPayment,
  type GatewaySettings,
} from "@/lib/money-flow-demo";
import { useFinanceOverview, useSettlements, vnd } from "@/lib/finance/payouts";
import { AdminPage } from "./admin-layout";

// Màn demo "Luồng tiền" (ADR-0035): chỉ hiện khi payment chạy cổng giả và bật DEMO_TOOLS_ENABLED.
// Mọi nút đều đi qua đường nghiệp vụ thật (IPN có chữ ký, job đối soát, refund worker, API finance):
// màn này không ghi thẳng vào payments hay sổ cái.

const REFUND_OUTCOMES: [GatewaySettings["refund_outcome"], string][] = [
  ["SUCCESS", "Hoàn tiền thành công"],
  ["REJECTED", "Cổng từ chối hoàn tiền (→ cần xử lý tay)"],
  ["LOST_RESPONSE", "Cổng đã hoàn nhưng mất phản hồi (→ tự đối soát)"],
];

// Bảng sổ cái: chừa khoảng giữa các cột, số tiền không xuống dòng; khung hẹp thì cuộn ngang thay vì dính chữ.
const LEDGER_TABLE = "w-full text-sm [&_td+td]:pl-4 [&_th+th]:pl-4";
const AMOUNT_CELL = "text-right whitespace-nowrap tabular-nums";

const PAYMENT_TONE: Record<string, "neutral" | "positive" | "strong" | "muted"> = {
  SUCCEEDED: "positive",
  PENDING: "neutral",
  FAILED: "muted",
  EXPIRED: "muted",
};

export function AdminMoneyFlowPage() {
  const info = useGatewayInfo();
  return (
    <AdminPage title="Luồng" emphasis="tiền">
      <p className="m-0 max-w-[65ch] text-muted-foreground">
        Màn trình diễn: mua vé với cổng thanh toán giả, theo dõi tiền đi qua sổ cái, hoàn tiền, đối
        soát và quyết toán.
      </p>
      {info.isPending ? (
        <p role="status" className="m-0">
          Đang tải…
        </p>
      ) : info.isError ? (
        <Alert>Chưa đọc được chế độ cổng thanh toán.</Alert>
      ) : info.data.mode !== "mock" || !info.data.demo_tools ? (
        <Alert tone="info" title="Công cụ demo đang tắt">
          Cổng thanh toán đang chạy chế độ <b>{info.data.mode}</b>. Màn này chỉ dùng khi{" "}
          <code>PAYMENT_GATEWAY_MODE=mock</code> và <code>DEMO_TOOLS_ENABLED=true</code> (môi trường
          local/demo, không bao giờ trên production).
        </Alert>
      ) : (
        <DemoBody />
      )}
    </AdminPage>
  );
}

function DemoBody() {
  const info = useGatewayInfo();
  return (
    <>
      <Alert tone="warning" title="Cổng thanh toán GIẢ LẬP">
        Chế độ <b>{info.data?.mode}</b> ({info.data?.mock_flow}). Không có tiền thật; kết quả thanh
        toán do người trình bày chọn.
      </Alert>
      <Scenarios />
      <Payments />
      <Reconciliation />
      <GatewaySettingsPanel />
      <Ledger />
      <SettlementPanel />
      <LedgerLookup />
    </>
  );
}

function Scenarios() {
  const scenarios = useDemoScenarios();
  return (
    <Panel
      title="Kịch bản có tên"
      description="Mỗi kịch bản cho kết quả cố định (không ngẫu nhiên). Chọn ở trang thanh toán giả hoặc ở bảng bên dưới."
    >
      {scenarios.isPending ? (
        <p role="status" className="m-0">
          Đang tải…
        </p>
      ) : scenarios.isError ? (
        <Alert>Chưa tải được danh sách kịch bản.</Alert>
      ) : (
        <ul aria-label="Kịch bản" className="m-0 grid list-none gap-3 p-0 md:grid-cols-2">
          {scenarios.data.items.map((item) => (
            <li key={item.name} className="rounded-[1rem] border border-foreground/12 p-4">
              <b>{item.label}</b> <span className="font-mono text-xs">{item.name}</span>
              <p className="m-0 text-sm text-muted-foreground">{item.description}</p>
              <p className="m-0 text-sm">
                <i>Minh họa:</i> {item.demonstrates}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Payments() {
  const payments = useDemoPayments();
  const scenarios = useDemoScenarios();
  return (
    <Panel
      title="Thanh toán gần đây"
      description="Trạng thái ở hai phía: payment-service (của sàn) và cổng giả (của VNPay giả lập). Lệch nhau chính là thứ đối soát phải tìm ra."
      actions={
        <Button type="button" variant="outline" size="sm" onClick={() => void payments.refetch()}>
          Tải lại
        </Button>
      }
    >
      {payments.isPending ? (
        <p role="status" className="m-0">
          Đang tải…
        </p>
      ) : payments.isError ? (
        <Alert>Chưa tải được danh sách thanh toán.</Alert>
      ) : payments.data.items.length === 0 ? (
        <EmptyState>Chưa có thanh toán nào. Mua một vé ở trang sự kiện để bắt đầu.</EmptyState>
      ) : (
        <ul aria-label="Thanh toán" className="m-0 flex list-none flex-col gap-3 p-0">
          {payments.data.items.map((row) => (
            <PaymentRow
              key={row.payment.id}
              row={row}
              scenarios={scenarios.data?.items.map((s) => [s.name, s.label] as const) ?? []}
            />
          ))}
        </ul>
      )}
    </Panel>
  );
}

function PaymentRow({
  row,
  scenarios,
}: {
  row: DemoPayment;
  scenarios: readonly (readonly [string, string])[];
}) {
  const decide = useDemoDecide();
  const resend = useDemoResendIpn();
  const age = useDemoAge();
  const [scenario, setScenario] = useState("SUCCESS");
  const { payment, gateway } = row;
  // Payment MOCK từ MockAdapter cũ (trước ADR-0035) không có giao dịch ở cổng giả: chỉ điều khiển được khi còn PENDING.
  const controllable =
    payment.provider === "MOCK" && (gateway !== null || payment.status === "PENDING");
  const error = decide.error ?? resend.error ?? age.error;
  return (
    <li
      aria-label={`Thanh toán ${payment.id}`}
      className="flex flex-col gap-2 rounded-[1rem] border border-foreground/12 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex flex-col">
          <b>
            {payment.purpose === "RESALE" ? "Mua lại vé" : "Đơn vé"}{" "}
            <span className="font-mono text-xs">{payment.ref_id}</span>
          </b>
          <span className="font-mono text-xs text-muted-foreground">{payment.id}</span>
        </span>
        <span className="flex flex-wrap items-center gap-2">
          <Badge tone={PAYMENT_TONE[payment.status] ?? "neutral"}>Sàn: {payment.status}</Badge>
          {gateway ? <Badge tone="muted">Cổng: {gateway.status}</Badge> : null}
          <span className="tabular-nums">{formatVnd(vnd(payment.amount_vnd))}</span>
        </span>
      </div>
      {gateway ? (
        <p className="m-0 text-sm text-muted-foreground">
          Kịch bản: <b>{gateway.scenario ?? "—"}</b> · mã phản hồi {gateway.response_code ?? "—"} ·
          IPN: {gateway.ipn_mode ?? "—"}, đã gửi {gateway.ipn_attempts} lần, phản hồi cuối{" "}
          {gateway.ipn_last_rsp ?? "—"}
          {gateway.paid_amount_vnd != null &&
          Number(gateway.paid_amount_vnd) !== Number(gateway.amount_vnd) ? (
            <>
              {" "}
              · <b>cổng thu {formatVnd(Number(gateway.paid_amount_vnd))}</b>
            </>
          ) : null}
        </p>
      ) : null}
      {row.refunds.length > 0 ? (
        <p className="m-0 text-sm">
          Hoàn tiền:{" "}
          {row.refunds.map((r) => `${r.status} ${formatVnd(vnd(r.amount_vnd))}`).join(", ")}
        </p>
      ) : null}
      {row.discrepancies.length > 0 ? (
        <Alert tone="warning" title="Đối soát phát hiện chênh lệch">
          {row.discrepancies.map((d) => (
            <span key={d.kind} className="block text-sm">
              {d.kind}: sàn {d.local_status ?? "—"} / cổng {d.gateway_status ?? "—"}
              {d.local_amount_vnd
                ? ` · ${d.local_amount_vnd} ≠ ${d.gateway_amount_vnd ?? "—"}`
                : ""}
              {d.resolution ? ` · ${d.resolution}` : ""}
            </span>
          ))}
        </Alert>
      ) : null}
      {controllable ? (
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-sm">
            Kịch bản
            <select
              aria-label={`Kịch bản cho ${payment.id}`}
              className="h-9 rounded-md border border-foreground/20 bg-field px-2"
              value={scenario}
              onChange={(event) => setScenario(event.target.value)}
            >
              {scenarios.map(([name, label]) => (
                <option key={name} value={name}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <Button
            type="button"
            size="sm"
            disabled={decide.isPending || (gateway !== null && gateway.status !== "CREATED")}
            onClick={() => decide.mutate({ paymentId: payment.id, scenario })}
          >
            Áp dụng kết quả
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={resend.isPending || !gateway || gateway.status === "CREATED"}
            onClick={() => resend.mutate(payment.id)}
          >
            Gửi lại IPN
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={age.isPending || payment.status !== "PENDING"}
            onClick={() => age.mutate({ paymentId: payment.id, minutes: 60 })}
          >
            Lùi giờ 60 phút
          </Button>
        </div>
      ) : null}
      {error ? (
        <Alert>Thao tác không thành công. Xem trạng thái hiện tại rồi thử lại.</Alert>
      ) : null}
    </li>
  );
}

function Reconciliation() {
  const run = useDemoRunReconciliation();
  return (
    <Panel
      title="Đối soát với cổng"
      description="Hỏi cổng giả (querydr) về các giao dịch còn chờ quá lâu, và so số tiền hai phía."
      actions={
        <Button type="button" disabled={run.isPending} onClick={() => run.mutate()}>
          {run.isPending ? "Đang gửi…" : "Chạy đối soát"}
        </Button>
      }
    >
      {run.isError ? (
        <Alert>Chưa chạy được đối soát (có thể đang trong thời gian chờ).</Alert>
      ) : null}
      {run.isSuccess ? (
        <Alert tone="success">
          Đã bắt đầu đối soát. Xem kết quả ở{" "}
          <Link className="underline" to="/admin/reconciliation">
            trang Đối soát
          </Link>
          .
        </Alert>
      ) : null}
    </Panel>
  );
}

function GatewaySettingsPanel() {
  const settings = useGatewaySettings();
  const update = useUpdateGatewaySettings();
  return (
    <Panel
      title="Cổng giả: hoàn tiền và độ trễ IPN"
      description="Quyết định cổng trả lời thế nào khi sàn gọi API hoàn tiền, và IPN của kịch bản “đến trễ” trễ bao lâu."
    >
      {settings.isPending ? (
        <p role="status" className="m-0">
          Đang tải…
        </p>
      ) : settings.isError ? (
        <Alert>Chưa tải được cấu hình cổng giả.</Alert>
      ) : (
        <div className="flex flex-wrap items-end gap-4">
          <label className="flex flex-col gap-1 text-sm">
            Kết cục hoàn tiền
            <select
              aria-label="Kết cục hoàn tiền"
              className="h-10 rounded-md border border-foreground/20 bg-field px-2"
              value={settings.data.refund_outcome}
              disabled={update.isPending}
              onChange={(event) =>
                update.mutate({
                  refund_outcome: event.target.value as GatewaySettings["refund_outcome"],
                })
              }
            >
              {REFUND_OUTCOMES.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <span className="text-sm">
            Độ trễ IPN: <b>{settings.data.ipn_delay_sec}</b> giây
          </span>
        </div>
      )}
      {update.isError ? <Alert>Chưa lưu được cấu hình.</Alert> : null}
    </Panel>
  );
}

function Ledger() {
  const balance = useTrialBalance();
  const overview = useFinanceOverview();
  const ledger = overview.data?.ledger;
  return (
    <Panel
      title="Sổ cái: bảng cân đối thử"
      description="Mỗi bút toán Nợ = Có. Tổng Nợ phải bằng tổng Có trên toàn sổ."
      actions={
        balance.data ? (
          <Badge tone={balance.data.balanced ? "positive" : "strong"}>
            {balance.data.balanced ? "Sổ cái cân" : "SỔ CÁI LỆCH"}
          </Badge>
        ) : null
      }
    >
      {balance.isPending ? (
        <p role="status" className="m-0">
          Đang tải…
        </p>
      ) : balance.isError ? (
        <Alert>Chưa tải được bảng cân đối.</Alert>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className={LEDGER_TABLE} aria-label="Bảng cân đối thử">
              <thead>
                <tr className="text-left">
                  <th>Tài khoản</th>
                  <th className="text-right">Nợ</th>
                  <th className="text-right">Có</th>
                  <th className="text-right">Số dư (Nợ − Có)</th>
                </tr>
              </thead>
              <tbody>
                {balance.data.accounts.map((a) => (
                  <tr key={`${a.account}:${a.provider ?? ""}`}>
                    <td>
                      {a.account}
                      {a.provider ? ` (${a.provider})` : ""}
                    </td>
                    <td className={AMOUNT_CELL}>{formatVnd(vnd(a.debit_vnd))}</td>
                    <td className={AMOUNT_CELL}>{formatVnd(vnd(a.credit_vnd))}</td>
                    <td className={AMOUNT_CELL}>{formatVnd(vnd(a.net_vnd))}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="font-bold">
                  <td>Tổng ({balance.data.entry_count} dòng)</td>
                  <td className={AMOUNT_CELL}>{formatVnd(vnd(balance.data.total_debit_vnd))}</td>
                  <td className={AMOUNT_CELL}>{formatVnd(vnd(balance.data.total_credit_vnd))}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
          {balance.data.unbalanced_transactions > 0 ? (
            <Alert>{balance.data.unbalanced_transactions} giao dịch sổ cái bị mất cân.</Alert>
          ) : null}
        </>
      )}
      {ledger ? (
        <p className="m-0 text-sm text-muted-foreground">
          Phí sàn đã ghi nhận {formatVnd(vnd(ledger.platform_fee_revenue_vnd))} · Phải trả ban tổ
          chức {formatVnd(vnd(ledger.organizer_payable_vnd))} · Phải trả người bán resale{" "}
          {formatVnd(vnd(ledger.seller_payable_vnd))} · Phí cổng đã chi{" "}
          {formatVnd(vnd(ledger.payment_gateway_fee_expense_vnd))} ·{" "}
          <Link className="underline" to="/admin/payouts">
            Quyết toán
          </Link>{" "}
          ·{" "}
          <Link className="underline" to="/admin/resale-payouts">
            Payout resale
          </Link>
        </p>
      ) : null}
    </Panel>
  );
}

const EPOCH = "2000-01-01T00:00:00.000Z";

/** Cuối kỳ lùi 15 giây so với hiện tại: finance từ chối period_end ở tương lai. */
const periodEnd = () => new Date(Date.now() - 15_000).toISOString();

type PeriodKey = "last" | "1" | "24" | "168";
const PERIODS: readonly (readonly [PeriodKey, string])[] = [
  ["last", "Từ lần ghi nhận gần nhất"],
  ["1", "1 giờ gần nhất (chỉ xem)"],
  ["24", "24 giờ gần nhất (chỉ xem)"],
  ["168", "7 ngày gần nhất (chỉ xem)"],
];

function SettlementPanel() {
  const settlements = useSettlements();
  const [key, setKey] = useState<PeriodKey>("last");
  // `to` đặt trong lazy initializer / handler (không trong render) để truy vấn và nút ghi nhận dùng cùng một kỳ.
  const [to, setTo] = useState(periodEnd);
  const record = useDemoRecordSettlement();
  const [reference, setReference] = useState("");
  const balance = useTrialBalance();
  // Kỳ mặc định bắt đầu đúng chỗ khoản MOCK gần nhất đã chốt, như cắt kỳ đối soát với cổng thật.
  const lastCutoff = settlements.data?.pages
    .flatMap((page) => page.items)
    .filter((s) => s.provider === "MOCK")
    .map((s) => s.period_end)
    .sort()
    .at(-1);
  const from =
    key === "last"
      ? (lastCutoff ?? EPOCH)
      : new Date(new Date(to).getTime() - Number(key) * 3600_000).toISOString();
  const validPeriod = new Date(from).getTime() < new Date(to).getTime();
  const report = useSettlementReport(from, to, validPeriod && !settlements.isPending);
  const receivable = balance.data?.accounts.find(
    (a) => a.account === "PROVIDER_RECEIVABLE" && a.provider === "MOCK",
  );
  const data = validPeriod ? report.data : undefined;
  const receivableNow = Number(receivable?.net_vnd ?? 0);
  // Ghi nhận khoản này làm phải thu của cổng giảm đúng (tiền về + phí) = thu − hoàn của kỳ. Còn dư nghĩa là sổ cái
  // và cổng lệch nhau từ trước (hoặc sổ cái có giao dịch mà cổng không có).
  const remainder = data ? receivableNow - (Number(data.net_vnd) + Number(data.fee_vnd)) : 0;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!data || reference.trim().length < 3 || key !== "last") return;
    record.mutate(
      {
        amount_vnd: data.net_vnd,
        fee_amount_vnd: data.fee_vnd,
        bank_reference: reference.trim(),
        period_start: lastCutoff,
        period_end: data.period_end,
      },
      {
        onSuccess: () => {
          setReference("");
          setTo(periodEnd());
        },
      },
    );
  };
  return (
    <Panel
      title="Báo cáo đối soát của cổng và ghi nhận tiền về ngân hàng"
      description="Cổng giả lập báo cáo tổng thu, hoàn và phí MDR như file đối soát của cổng thật. Ghi nhận khoản này sẽ giảm phải thu của cổng và ghi phí cổng vào sổ cái."
    >
      <label className="flex items-center gap-2 text-sm">
        Kỳ báo cáo
        <select
          aria-label="Kỳ báo cáo"
          className="h-9 rounded-md border border-foreground/20 bg-field px-2"
          value={key}
          onChange={(event) => {
            setKey(event.target.value as PeriodKey);
            setTo(periodEnd());
          }}
        >
          {PERIODS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {settlements.isPending || (validPeriod && report.isPending) ? (
        <p role="status" className="m-0">
          Đang tải…
        </p>
      ) : !validPeriod ? (
        <EmptyState>Chưa có giao dịch mới kể từ lần ghi nhận gần nhất.</EmptyState>
      ) : report.isError || !data ? (
        <Alert>Chưa tải được báo cáo của cổng.</Alert>
      ) : (
        <dl
          aria-label="Báo cáo cổng"
          className="m-0 grid max-w-xl grid-cols-[minmax(10rem,1fr)_auto] gap-x-6 gap-y-1 text-sm"
        >
          <dt>Kỳ</dt>
          <dd className="m-0 text-right">
            {key === "last" && !lastCutoff ? "từ đầu" : formatDateTime(data.period_start)} →{" "}
            {formatDateTime(data.period_end)}
          </dd>
          <dt>Số giao dịch thu / hoàn</dt>
          <dd className="m-0 text-right tabular-nums">
            {data.payment_count} / {data.refund_count}
          </dd>
          <dt>Tổng thu</dt>
          <dd className="m-0 text-right tabular-nums">{formatVnd(vnd(data.gross_vnd))}</dd>
          <dt>Đã hoàn</dt>
          <dd className="m-0 text-right tabular-nums">{formatVnd(vnd(data.refunded_vnd))}</dd>
          <dt>Phí cổng ({(data.fee_bps / 100).toFixed(2)}%)</dt>
          <dd className="m-0 text-right tabular-nums">{formatVnd(vnd(data.fee_vnd))}</dd>
          <dt className="font-bold">Cổng chuyển về ngân hàng</dt>
          <dd className="m-0 text-right font-bold tabular-nums">{formatVnd(vnd(data.net_vnd))}</dd>
          <dt>Phải thu của cổng trên sổ cái (hiện tại)</dt>
          <dd className="m-0 text-right tabular-nums">{formatVnd(receivableNow)}</dd>
          {key === "last" ? (
            <>
              <dt>Còn lại sau khi ghi nhận khoản này</dt>
              <dd className="m-0 text-right tabular-nums">
                <b>{formatVnd(remainder)}</b>
                <br />
                {remainder === 0
                  ? "khớp với cổng"
                  : remainder > 0
                    ? "LỆCH: sổ cái còn phải thu mà cổng không báo"
                    : "LỆCH: cổng báo thu nhiều hơn sổ cái đã ghi nhận"}
              </dd>
            </>
          ) : null}
        </dl>
      )}
      <form className="flex flex-wrap items-end gap-3" onSubmit={submit}>
        <label className="flex flex-col gap-1 text-sm">
          Mã giao dịch ngân hàng
          <input
            aria-label="Mã giao dịch ngân hàng"
            className="h-10 rounded-md border border-foreground/20 bg-field px-2"
            value={reference}
            onChange={(event) => setReference(event.target.value)}
            placeholder="MOCKSETTLE-001"
          />
        </label>
        <Button
          type="submit"
          disabled={
            record.isPending ||
            !data ||
            key !== "last" ||
            Number(data.net_vnd) <= 0 ||
            reference.trim().length < 3
          }
        >
          {record.isPending ? "Đang ghi…" : "Ghi nhận tiền về"}
        </Button>
      </form>
      {record.isSuccess ? (
        <Alert tone="success">Đã ghi nhận khoản tiền về và phí cổng.</Alert>
      ) : null}
      {record.isError ? (
        <Alert>
          Chưa ghi nhận được: số tiền có thể vượt phải thu của cổng trên sổ cái (cổng báo thu nhiều
          hơn sổ cái đã ghi nhận), hoặc mã giao dịch bị trùng.
        </Alert>
      ) : null}
    </Panel>
  );
}

function LedgerLookup() {
  const [input, setInput] = useState("");
  const [refId, setRefId] = useState("");
  const entries = useLedgerEntries(refId);
  return (
    <Panel
      title="Tra bút toán theo mã"
      description="Nhập mã đơn, mã đơn resale, mã payout hoặc mã hoàn tiền để xem các dòng Nợ/Có của nó."
    >
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          setRefId(input.trim());
        }}
      >
        <label className="flex flex-col gap-1 text-sm">
          Mã tham chiếu (UUID)
          <input
            aria-label="Mã tham chiếu"
            className="h-10 w-96 max-w-full rounded-md border border-foreground/20 bg-field px-2 font-mono"
            value={input}
            onChange={(event) => setInput(event.target.value)}
          />
        </label>
        <Button type="submit" disabled={input.trim().length === 0}>
          Tra cứu
        </Button>
      </form>
      {entries.isError ? <Alert>Mã không hợp lệ hoặc chưa tải được sổ cái.</Alert> : null}
      {entries.data ? (
        entries.data.items.length === 0 ? (
          <EmptyState>Không có bút toán nào cho mã này.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className={LEDGER_TABLE} aria-label="Bút toán">
              <thead>
                <tr className="text-left">
                  <th>Loại</th>
                  <th>Tài khoản</th>
                  <th className="text-right">Nợ</th>
                  <th className="text-right">Có</th>
                  <th>Lúc</th>
                </tr>
              </thead>
              <tbody>
                {entries.data.items.map((e) => (
                  <tr key={e.id}>
                    <td>{e.kind}</td>
                    <td>
                      {e.account}
                      {e.provider ? ` (${e.provider})` : ""}
                    </td>
                    <td className={AMOUNT_CELL}>
                      {Number(e.debit_vnd) > 0 ? formatVnd(vnd(e.debit_vnd)) : ""}
                    </td>
                    <td className={AMOUNT_CELL}>
                      {Number(e.credit_vnd) > 0 ? formatVnd(vnd(e.credit_vnd)) : ""}
                    </td>
                    <td className="whitespace-nowrap">{formatDateTime(e.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : null}
    </Panel>
  );
}
