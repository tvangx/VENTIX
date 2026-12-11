import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { BankAccountCard, BankAccountForm } from "@/components/finance/bank-account-form";
import { PayoutStatusBadge } from "@/components/finance/payout-breakdown";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Badge, EmptyState, Panel } from "@/components/ui/panel";
import { formatDate, formatVnd } from "@/lib/catalog/format";
import { bankBody } from "@/lib/finance/bank";
import {
  financeErrorMessage,
  PAYOUT_STATUS_LABELS,
  useCreateAdminPayout,
  useFinanceEvents,
  useFinanceOverview,
  usePlatformAccount,
  useSavePlatformAccount,
  vnd,
  type FinanceEventRow,
  type FinanceOverview,
  type PayoutStatus,
  type PlatformAccountInput,
} from "@/lib/finance/payouts";
import { TextField } from "../organizer/wizard/form-parts";
import { AdminPage, QueryState } from "./admin-layout";

// Tổng quan tài chính của sàn (T-406): số dư sổ cái, doanh thu chưa quyết toán, các đợt quyết toán
// theo trạng thái, công nợ thu hồi, tài khoản ngân hàng nhận tiền của sàn và đối soát từng sự kiện.

export function AdminFinancePage() {
  const overview = useFinanceOverview();
  return (
    <AdminPage
      title="Tài"
      emphasis="chính"
      description="Dòng tiền toàn sàn theo sổ cái kép: tiền cổng thanh toán chưa về, tiền đã về ngân hàng sàn, VAT phải nộp, phí sàn và phần phải trả ban tổ chức."
    >
      <QueryState query={overview}>
        {(o) => (
          <>
            {!o.config.bank_encryption_configured ? (
              <Alert tone="warning" title="Chưa cấu hình khóa mã hóa tài khoản ngân hàng">
                Máy chủ finance thiếu FINANCE_BANK_ENCRYPTION_KEYS nên chưa lưu được tài khoản ngân
                hàng của sàn và ban tổ chức.
              </Alert>
            ) : null}
            <ul
              aria-label="Số dư sổ cái"
              className="m-0 grid list-none gap-x-4 gap-y-4 p-0 sm:grid-cols-2 xl:grid-cols-4"
            >
              <Tile label="Tiền tại ngân hàng sàn" value={o.ledger.platform_cash_vnd} hero />
              <Tile
                label="Cổng thanh toán chưa chuyển về"
                value={o.ledger.provider_receivable_vnd}
              />
              <Tile
                label="Chi phí cổng thanh toán"
                value={o.ledger.payment_gateway_fee_expense_vnd}
                note="Phí MDR đã ghi nhận"
              />
              <Tile label="Phải trả ban tổ chức" value={o.ledger.organizer_payable_vnd} />
              <Tile label="Phải trả người bán resale" value={o.ledger.seller_payable_vnd} />
              <Tile
                label="Quỹ người bán chờ xử lý"
                value={o.ledger.unclaimed_seller_funds_vnd}
                note="Payout resale bị từ chối, chờ trả lại hoặc sung công"
              />
              <Tile label="Doanh thu phí sàn" value={o.ledger.platform_fee_revenue_vnd} />
              <Tile label="VAT phải nộp" value={o.ledger.vat_payable_total_vnd} />
              <Tile label="Doanh thu chưa phân bổ" value={o.ledger.unallocated_net_revenue_vnd} />
              <Tile
                label="Công nợ thu hồi"
                value={o.open_clawbacks.outstanding_vnd}
                note={`${o.open_clawbacks.open_count} khoản mở`}
              />
              <Tile
                label="Chưa quyết toán"
                value={o.unsettled_revenue.net_vnd}
                note={`${o.unsettled_revenue.event_count} sự kiện · ${o.unsettled_revenue.record_count} đơn`}
              />
            </ul>
            <ProviderReceivables ledger={o.ledger} />
            <Panel
              title="Quyết toán theo trạng thái"
              description={`Phí sàn ${Math.round(o.config.platform_fee_rate * 1000) / 10}% · chờ ${o.config.payout_hold_hours} giờ sau sự kiện mới quyết toán.`}
              actions={
                <Button asChild variant="outline" size="sm">
                  <Link to="/admin/payouts">Xem các đợt</Link>
                </Button>
              }
            >
              {o.payouts_by_status.length === 0 ? (
                <p className="m-0 text-muted-foreground">Chưa có đợt quyết toán nào.</p>
              ) : (
                <ul className="m-0 flex list-none flex-wrap gap-3 p-0">
                  {o.payouts_by_status.map((bucket) => (
                    <li key={bucket.status}>
                      <Link
                        to={`/admin/payouts?status=${bucket.status}`}
                        className="flex flex-col gap-1 rounded-[0.875rem] border border-foreground/12 px-4 py-3 text-foreground no-underline hover:bg-accent"
                      >
                        <span className="text-sm">
                          {PAYOUT_STATUS_LABELS[bucket.status as PayoutStatus] ?? bucket.status} ·{" "}
                          {bucket.count}
                        </span>
                        <b className="tabular-nums">{formatVnd(vnd(bucket.payout_amount_vnd))}</b>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </>
        )}
      </QueryState>
      <PlatformAccountPanel />
      <EventsTable />
    </AdminPage>
  );
}

/** Tiền từng cổng thanh toán còn phải chuyển về, tách theo cổng. */
function ProviderReceivables({ ledger }: { ledger: FinanceOverview["ledger"] }) {
  const unallocated = vnd(ledger.provider_receivable_unallocated_vnd);
  const rows = ledger.provider_receivable_by_provider;
  if (rows.length === 0 && unallocated === 0) return null;
  return (
    <Panel
      title="Cổng thanh toán chưa chuyển về, theo cổng"
      description="Tiền khách đã trả nhưng cổng chưa chuyển về ngân hàng sàn."
    >
      <ul
        aria-label="Phải thu theo cổng thanh toán"
        className="m-0 flex list-none flex-wrap gap-3 p-0"
      >
        {rows.map((row) => (
          <li
            key={row.provider}
            className="flex flex-col gap-1 rounded-[0.875rem] border border-foreground/12 px-4 py-3"
          >
            <span className="text-sm">Cổng {row.provider}</span>
            <b className="tabular-nums">{formatVnd(vnd(row.balance_vnd))}</b>
          </li>
        ))}
        {unallocated !== 0 ? (
          <li className="flex flex-col gap-1 rounded-[0.875rem] border border-foreground/12 px-4 py-3">
            <span className="text-sm">Chưa gán cổng (dữ liệu cũ)</span>
            <b className="tabular-nums">{formatVnd(unallocated)}</b>
          </li>
        ) : null}
      </ul>
    </Panel>
  );
}

function Tile({
  label,
  value,
  note,
  hero = false,
}: {
  label: string;
  value: string;
  note?: string;
  hero?: boolean;
}) {
  return (
    <li
      className={
        hero
          ? "row-span-3 grid grid-rows-subgrid gap-y-1.5 rounded-[1.25rem] bg-[#11804a] p-5 text-white"
          : "row-span-3 grid grid-rows-subgrid gap-y-1.5 rounded-[1.25rem] border border-foreground/10 bg-card p-5 text-card-foreground"
      }
    >
      <span className="text-sm font-semibold opacity-85">{label}</span>
      <b className="text-2xl leading-none font-extrabold tracking-[-0.03em] tabular-nums">
        {formatVnd(vnd(value))}
      </b>
      {/* Luôn có ô ghi chú (rỗng nếu không có) để nhãn/số/ghi chú của các thẻ cùng hàng thẳng
          hàng nhau qua subgrid, kể cả khi nhãn dài xuống hai dòng. */}
      <span className="text-sm opacity-75">{note}</span>
    </li>
  );
}

const GATEWAYS: PlatformAccountInput["gateway_provider"][] = ["VNPAY", "MOMO", "MOCK"];

function PlatformAccountPanel() {
  const account = usePlatformAccount();
  const save = useSavePlatformAccount();
  const [editing, setEditing] = useState(false);
  const [gateway, setGateway] = useState<PlatformAccountInput["gateway_provider"]>("VNPAY");
  return (
    <Panel
      title="Tài khoản ngân hàng của sàn"
      description="Nơi cổng thanh toán chuyển tiền về; dùng khi ghi nhận đối soát."
    >
      <QueryState query={account}>
        {({ account: current }) =>
          current && !editing ? (
            <div className="flex flex-col items-start gap-3">
              <Badge>Cổng {current.gateway_provider}</Badge>
              <BankAccountCard account={current} />
              <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>
                Đổi tài khoản
              </Button>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {!current ? (
                <Alert tone="warning">Chưa cấu hình tài khoản ngân hàng của sàn.</Alert>
              ) : null}
              <BankAccountForm
                submitLabel="Lưu tài khoản sàn"
                withTax={false}
                pending={save.isPending}
                onCancel={current ? () => setEditing(false) : undefined}
                extra={
                  <label className="flex flex-col gap-1.5 text-sm font-semibold">
                    Cổng thanh toán
                    <select
                      value={gateway}
                      onChange={(e) =>
                        setGateway(e.target.value as PlatformAccountInput["gateway_provider"])
                      }
                      className="h-12 max-w-xs rounded-[0.75rem] border-0 border-b-4 border-input bg-field px-3 pt-1 text-base"
                    >
                      {GATEWAYS.map((g) => (
                        <option key={g} value={g}>
                          {g}
                        </option>
                      ))}
                    </select>
                  </label>
                }
                onSubmit={(fields) => {
                  const body = bankBody(fields);
                  save.mutate(
                    {
                      bank_code: body.bank_code,
                      bank_name: body.bank_name,
                      branch_name: body.branch_name,
                      account_holder_name: body.account_holder_name,
                      account_number: body.account_number,
                      note: body.note,
                      gateway_provider: gateway,
                    },
                    { onSuccess: () => setEditing(false) },
                  );
                }}
              />
              {save.isError ? <Alert>{financeErrorMessage(save.error)}</Alert> : null}
            </div>
          )
        }
      </QueryState>
    </Panel>
  );
}

type EventFilter = "ALL" | "UNSETTLED" | "ACTIVE" | "NO_ACCOUNT" | "CANCELLED";

const EVENT_FILTERS: Record<EventFilter, string> = {
  ALL: "Tất cả sự kiện",
  UNSETTLED: "Còn doanh thu chưa quyết toán",
  ACTIVE: "Đang có đợt quyết toán",
  NO_ACCOUNT: "Chưa có tài khoản nhận",
  CANCELLED: "Đã hủy",
};

function matchesFilter(row: FinanceEventRow, filter: EventFilter): boolean {
  switch (filter) {
    case "UNSETTLED":
      return vnd(row.unsettled_net_vnd) > 0;
    case "ACTIVE":
      return row.active_payout_id !== null;
    case "NO_ACCOUNT":
      return !row.has_bank_account;
    case "CANCELLED":
      return row.status === "CANCELLED";
    default:
      return true;
  }
}

function EventsTable() {
  const events = useFinanceEvents();
  const [filter, setFilter] = useState<EventFilter>("ALL");
  const [search, setSearch] = useState("");
  const all = events.data?.pages.flatMap((page) => page.items) ?? [];
  const needle = search.trim().toLowerCase();
  const rows = all.filter(
    (row) => matchesFilter(row, filter) && (!needle || row.title.toLowerCase().includes(needle)),
  );
  return (
    <Panel
      title="Đối soát theo sự kiện"
      description="Doanh thu, tài khoản nhận và trạng thái quyết toán của từng sự kiện."
    >
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1.5 text-sm font-semibold">
          Lọc
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value as EventFilter)}
            className="h-11 min-w-[14rem] rounded-full border-2 border-foreground/15 bg-card px-4 text-base font-semibold"
          >
            {(Object.keys(EVENT_FILTERS) as EventFilter[]).map((key) => (
              <option key={key} value={key}>
                {EVENT_FILTERS[key]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-semibold">
          Tìm theo tên
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-11 min-w-[14rem] rounded-full border-2 border-foreground/15 bg-card px-4 text-base"
          />
        </label>
      </div>
      {events.isPending ? (
        <p role="status" className="m-0">
          Đang tải…
        </p>
      ) : events.isError ? (
        <Alert>Lỗi: chưa tải được bảng đối soát.</Alert>
      ) : all.length === 0 ? (
        <EmptyState>Chưa có sự kiện nào có doanh thu.</EmptyState>
      ) : rows.length === 0 ? (
        <EmptyState
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setFilter("ALL");
                setSearch("");
              }}
            >
              Bỏ lọc
            </Button>
          }
        >
          Không có sự kiện nào khớp bộ lọc ({all.length} sự kiện đã tải).
        </EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table
            aria-label="Đối soát theo sự kiện"
            className="w-full min-w-[52rem] border-collapse text-[0.9375rem] tabular-nums [&_td]:px-3 [&_th]:px-3 [&_td:first-child]:pl-0 [&_th:first-child]:pl-0 [&_td:last-child]:pr-0 [&_th:last-child]:pr-0"
          >
            <thead>
              <tr className="text-left text-sm text-muted-foreground">
                <th className="py-2 font-semibold">Sự kiện</th>
                <th className="py-2 text-right font-semibold">Sau VAT</th>
                <th className="py-2 text-right font-semibold">Chưa quyết toán</th>
                <th className="py-2 text-right font-semibold">Đã chi</th>
                <th className="py-2 font-semibold">Tài khoản</th>
                <th className="py-2 font-semibold">Quyết toán</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <EventRow key={row.event_id} row={row} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {events.hasNextPage ? (
        <Button
          type="button"
          variant="outline"
          className="self-center"
          onClick={() => void events.fetchNextPage()}
        >
          Xem thêm
        </Button>
      ) : null}
    </Panel>
  );
}

/** Một sự kiện trong bảng đối soát; "Lập quyết toán" mở form ngay dưới dòng. */
function EventRow({ row }: { row: FinanceEventRow }) {
  const create = useCreateAdminPayout();
  const [open, setOpen] = useState(false);
  const [force, setForce] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string>();
  const canCreate =
    !row.active_payout_id &&
    vnd(row.unsettled_net_vnd) > 0 &&
    row.has_bank_account &&
    row.status !== "CANCELLED";

  const submit = (event: FormEvent) => {
    event.preventDefault();
    // Finance bắt buộc ghi chú (≥ 3 ký tự) khi Admin lập trước khi hết thời gian chờ hoàn tiền.
    if (force && note.trim().length < 3) {
      setError("Ghi rõ lý do lập sớm (ít nhất 3 ký tự)");
      return;
    }
    setError(undefined);
    create.mutate(
      {
        event_id: row.event_id,
        force_before_hold_end: force || undefined,
        note: note.trim() || undefined,
      },
      { onSuccess: () => setOpen(false) },
    );
  };

  return (
    <>
      <tr className="border-t border-foreground/10 align-top">
        <td className="py-2.5">
          <b className="block">{row.title}</b>
          <span className="text-sm text-muted-foreground">
            {row.start_at ? formatDate(row.start_at) : ""}
            {row.status === "CANCELLED" ? " · đã hủy" : ""}
          </span>
        </td>
        <td className="py-2.5 text-right">{formatVnd(vnd(row.net_vnd))}</td>
        <td className="py-2.5 text-right">
          {formatVnd(vnd(row.unsettled_net_vnd))}
          <span className="block text-sm text-muted-foreground">
            {row.unsettled_record_count} đơn
          </span>
        </td>
        <td className="py-2.5 text-right">{formatVnd(vnd(row.paid_payout_vnd))}</td>
        <td className="py-2.5">
          {row.has_bank_account ? (
            row.bank_account_masked
          ) : (
            <span className="font-bold text-destructive">Chưa có</span>
          )}
        </td>
        <td className="py-2.5">
          {row.active_payout_id && row.active_payout_status ? (
            <Link to={`/admin/payouts/${row.active_payout_id}`} className="no-underline">
              <PayoutStatusBadge status={row.active_payout_status as PayoutStatus} />
            </Link>
          ) : canCreate ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
            >
              Lập quyết toán
            </Button>
          ) : (
            <span className="text-muted-foreground">—</span>
          )}
        </td>
      </tr>
      {open ? (
        <tr>
          <td colSpan={6} className="pb-4">
            <form
              noValidate
              onSubmit={submit}
              aria-label={`Lập quyết toán cho ${row.title}`}
              className="flex max-w-xl flex-col gap-3 rounded-[1rem] border border-foreground/12 bg-field p-4"
            >
              <label className="flex items-start gap-2 text-[0.9375rem]">
                <input
                  type="checkbox"
                  checked={force}
                  onChange={(e) => setForce(e.target.checked)}
                  className="mt-1 size-4"
                />
                <span>
                  Lập trước khi hết thời gian chờ hoàn tiền
                  <span className="block text-sm text-muted-foreground">
                    Chỉ dùng khi đã kiểm tra không còn yêu cầu hoàn tiền; bắt buộc ghi lý do.
                  </span>
                </span>
              </label>
              <TextField
                label={force ? "Lý do lập sớm" : "Ghi chú (không bắt buộc)"}
                value={note}
                maxLength={500}
                onChange={(e) => setNote(e.target.value)}
                error={error}
              />
              {create.isError ? <Alert>{financeErrorMessage(create.error)}</Alert> : null}
              <div className="flex gap-2">
                <Button type="submit" size="sm" disabled={create.isPending}>
                  {create.isPending ? "Đang lập…" : "Lập quyết toán"}
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
                  Hủy
                </Button>
              </div>
            </form>
          </td>
        </tr>
      ) : null}
    </>
  );
}
