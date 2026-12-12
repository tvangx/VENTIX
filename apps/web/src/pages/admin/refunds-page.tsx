import { useState, type FormEvent } from "react";
import { EventPicker } from "@/components/search/event-picker";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Badge, EmptyState, InfoGrid, Panel } from "@/components/ui/panel";
import { Pager, ShortId, usePages } from "@/components/ui/pager";
import { toProblem } from "@/lib/api";
import {
  useRefundBatch,
  useRefundEvent,
  useRefundOrder,
  useRefunds,
  useRetryRefund,
  type RefundSort,
  type RefundStatus,
} from "@/lib/admin";
import { formatDateTime, formatVnd } from "@/lib/catalog/format";
import type { EventRef } from "@/lib/catalog/sale";
import { useFinanceEvents } from "@/lib/finance/payouts";
import { CheckField, TextField } from "../organizer/wizard/form-parts";
import { ActionError, AdminPage, QueryState } from "./admin-layout";

// Hoàn tiền (V-508): cả sự kiện (lô), một đơn lẻ theo mã đơn, và theo dõi mọi khoản hoàn theo trạng
// thái. Sự kiện để hoàn lô lấy từ catalog (đang mở bán) và từ finance (đã kết thúc / đã hủy).

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const STATUS_LABELS: Record<RefundStatus, string> = {
  PENDING: "Chờ xử lý",
  PROCESSING: "Đang hoàn",
  SUCCEEDED: "Đã hoàn",
  NEEDS_MANUAL: "Cần xử lý tay",
};

/** Khoản chờ xử lý quá lâu coi là bất thường (ví dụ cổng VNPay chưa bật hoàn tiền tự động). */
export const STALE_PENDING_MS = 60 * 60 * 1000;

export function sortNewestFirst<T extends { created_at?: string | null }>(items: T[]): T[] {
  return [...items].sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
}

const ORDER_REFUND_ERRORS: Record<string, string> = {
  PAYMENT_NOT_REFUNDABLE: "Đơn này chưa thanh toán hoặc đã được hoàn tiền.",
  REFUND_CONFLICT: "Đơn này đang có một lệnh hoàn tiền khác.",
  EVENT_NOT_READY: "Đơn chưa sẵn sàng để hoàn tiền.",
  REFUND_BLOCKED_RESOLD_TICKET:
    "Không thể hoàn tiền đơn này vì có vé đã được bán lại (hoặc đang đăng bán lại). Hoàn tiền đơn gốc sẽ thu hồi vé của người mua lại. Hãy gỡ tin đăng, hoặc xử lý riêng từng vé, rồi thử lại.",
  REFUND_CHECK_UNAVAILABLE:
    "Chưa kiểm tra được vé bán lại của đơn này nên chưa thể hoàn tiền. Thử lại sau ít phút.",
};

export function AdminRefundsPage() {
  return (
    <AdminPage title="Hoàn" emphasis="tiền">
      <EventRefund />
      <OrderRefund />
      <RefundList />
    </AdminPage>
  );
}

function EventRefund() {
  const refund = useRefundEvent();
  const finance = useFinanceEvents();
  const extra: EventRef[] = (finance.data?.pages ?? [])
    .flatMap((page) => page.items)
    .map((row) => ({ id: row.event_id, title: row.title, start_at: row.start_at ?? "" }));
  const [target, setTarget] = useState<EventRef | null>(null);
  const [targetError, setTargetError] = useState<string>();
  return (
    <Panel
      title="Hoàn tiền cả sự kiện"
      description="Mọi đơn đã thanh toán của sự kiện được hoàn. Tìm được cả sự kiện đã kết thúc hoặc đã hủy."
    >
      <form
        className="flex max-w-xl flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (!target) {
            setTargetError("Chọn sự kiện cần hoàn tiền");
            return;
          }
          const form = new FormData(event.currentTarget);
          refund.mutate({ event_id: target.id, reason: String(form.get("reason")).trim() });
        }}
      >
        <EventPicker
          selected={target}
          onChange={(next) => {
            setTarget(next);
            setTargetError(undefined);
          }}
          inputLabel="Tìm sự kiện cần hoàn tiền"
          hint="Chọn sự kiện cần hoàn tiền."
          error={targetError}
          extraEvents={extra}
        />
        <TextField label="Lý do" name="reason" required pattern=".*\S.*" maxLength={255} />
        <CheckField
          label="Hoàn toàn bộ tiền cho mọi đơn của sự kiện này"
          hint="Không rút lại được."
          required
        />
        <ActionError show={refund.isError} />
        <Button type="submit" className="self-start" disabled={refund.isPending}>
          Hoàn tiền cả sự kiện
        </Button>
      </form>
      {refund.data?.id ? <BatchProgress id={refund.data.id} /> : null}
    </Panel>
  );
}

function OrderRefund() {
  const refund = useRefundOrder();
  const [orderId, setOrderId] = useState("");
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (!UUID_RE.test(orderId.trim())) found.orderId = "Mã đơn có dạng UUID (36 ký tự)";
    if (!reason.trim()) found.reason = "Nhập lý do";
    if (!confirmed) found.confirmed = "Đánh dấu xác nhận trước khi hoàn tiền";
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    refund.mutate(
      { order_id: orderId.trim(), reason: reason.trim() },
      {
        onSuccess: () => {
          setOrderId("");
          setReason("");
          setConfirmed(false);
        },
      },
    );
  };

  const code = toProblem(refund.error)?.code ?? "";
  return (
    <Panel title="Hoàn tiền một đơn" description="Dùng khi khách khiếu nại hoặc một đơn bị lỗi.">
      <form noValidate onSubmit={submit} className="flex max-w-xl flex-col gap-4">
        <TextField
          label="Mã đơn hàng"
          value={orderId}
          autoComplete="off"
          onChange={(e) => setOrderId(e.target.value)}
          error={errors.orderId}
        />
        <TextField
          label="Lý do hoàn"
          value={reason}
          maxLength={255}
          onChange={(e) => setReason(e.target.value)}
          error={errors.reason}
        />
        <label className="flex items-start gap-2 text-[0.9375rem]">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
            className="mt-1 size-4"
          />
          <span>
            Hoàn toàn bộ tiền của đơn này
            <span className="block text-sm text-muted-foreground">Không rút lại được.</span>
          </span>
        </label>
        {errors.confirmed ? <Alert>{errors.confirmed}</Alert> : null}
        {refund.isError ? (
          <Alert>{ORDER_REFUND_ERRORS[code] ?? "Lỗi: chưa hoàn được. Thử lại nhé."}</Alert>
        ) : null}
        {refund.isSuccess ? (
          <Alert tone="success">Đã tạo lệnh hoàn tiền, theo dõi ở danh sách bên dưới.</Alert>
        ) : null}
        <Button type="submit" className="self-start" disabled={refund.isPending}>
          {refund.isPending ? "Đang gửi…" : "Hoàn tiền đơn này"}
        </Button>
      </form>
    </Panel>
  );
}

function RefundList() {
  const [status, setStatus] = useState<RefundStatus | "">("");
  const [renderedAt] = useState(() => Date.now());
  const [sort, setSort] = useState<RefundSort>("created_at_desc");
  const [orderText, setOrderText] = useState("");
  const orderFilter = orderText.trim();
  const orderValid = orderFilter === "" || UUID_RE.test(orderFilter);
  const refunds = useRefunds(status, orderValid ? orderFilter : "", sort);
  const retry = useRetryRefund();
  const pages = usePages(refunds, `${status}|${orderValid ? orderFilter : ""}|${sort}`);
  const rows = pages.items;
  const stalePending = rows.filter(
    (item) =>
      item.status === "PENDING" &&
      item.created_at &&
      renderedAt - Date.parse(item.created_at) > STALE_PENDING_MS,
  ).length;
  return (
    <Panel
      title="Các khoản hoàn tiền"
      description="Khoản cần xử lý tay là khoản chưa xác nhận được kết quả với cổng thanh toán."
      actions={
        <div className="flex flex-wrap items-end gap-3">
          <TextField
            label="Lọc theo mã đơn"
            value={orderText}
            maxLength={36}
            placeholder="UUID của đơn"
            onChange={(e) => setOrderText(e.target.value)}
            error={orderValid ? undefined : "Mã đơn có dạng UUID (36 ký tự)"}
          />
          <label className="flex items-center gap-2 text-sm font-semibold">
            Trạng thái
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as RefundStatus | "")}
              className="h-10 rounded-full border-2 border-foreground/15 bg-card px-4 text-[0.9375rem] font-semibold"
            >
              <option value="">Tất cả</option>
              {(Object.keys(STATUS_LABELS) as RefundStatus[]).map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABELS[s]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm font-semibold">
            Sắp xếp
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as RefundSort)}
              className="h-10 rounded-full border-2 border-foreground/15 bg-card px-4 text-[0.9375rem] font-semibold"
            >
              <option value="created_at_desc">Mới nhất trước</option>
              <option value="created_at_asc">Cũ nhất trước</option>
            </select>
          </label>
        </div>
      }
    >
      <ActionError show={retry.isError} />
      {stalePending > 0 ? (
        <Alert tone="warning" title={`${stalePending} khoản chờ xử lý quá 1 giờ`}>
          Hoàn tiền qua VNPay chỉ chạy khi máy chủ bật VNPAY_REFUND_ENABLED (mặc định tắt). Nếu các
          khoản này không tiến triển, nhờ người phụ trách hạ tầng kiểm tra cờ đó và quyền merchant.
        </Alert>
      ) : null}
      {rows.some((item) => item.status === "NEEDS_MANUAL") ? (
        <Alert tone="info" title="Khoản cần xử lý tay">
          Hệ thống chưa chứng minh được tiền đã hoàn hay chưa. “Thử lại” chỉ xếp lại để đối soát với
          cổng thanh toán, không tự đánh dấu là đã hoàn. Hãy kiểm tra giao dịch trong cổng thanh
          toán trước khi bấm.
        </Alert>
      ) : null}
      {refunds.isPending ? (
        <p role="status" className="m-0">
          Đang tải…
        </p>
      ) : refunds.isError ? (
        <Alert>Lỗi: chưa tải được danh sách hoàn tiền.</Alert>
      ) : rows.length === 0 ? (
        <EmptyState>Không có khoản nào.</EmptyState>
      ) : (
        <ul aria-label="Các khoản hoàn tiền" className="m-0 flex list-none flex-col gap-3 p-0">
          {rows.map((item) => (
            <li
              key={item.id}
              className="flex flex-wrap items-end justify-between gap-3 rounded-[1rem] border border-foreground/12 p-3"
            >
              <InfoGrid
                className="flex-[1_1_20rem]"
                columns={4}
                items={[
                  [
                    "Số tiền",
                    <>
                      {formatVnd(Number(item.amount_vnd))}
                      {item.id ? (
                        <span className="block">
                          <ShortId id={item.id} />
                        </span>
                      ) : null}
                    </>,
                  ],
                  item.purpose === "RESALE"
                    ? [
                        "Đơn resale",
                        <span className="font-mono text-sm break-all">
                          {item.resale_order_id ?? "—"}
                        </span>,
                      ]
                    : [
                        "Đơn",
                        <span className="font-mono text-sm break-all">{item.order_id ?? "—"}</span>,
                      ],
                  [
                    "Trạng thái",
                    <Badge tone={item.status === "SUCCEEDED" ? "positive" : "neutral"}>
                      {STATUS_LABELS[item.status as RefundStatus] ?? item.status}
                    </Badge>,
                  ],
                  ["Lý do", item.reason],
                  item.last_error
                    ? ["Lỗi", <span className="font-mono text-sm">{item.last_error}</span>]
                    : ["Tạo lúc", item.created_at ? formatDateTime(item.created_at) : "—"],
                ]}
              />
              {item.status === "NEEDS_MANUAL" ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={retry.isPending}
                  onClick={() => retry.mutate(item.id ?? "")}
                >
                  Thử lại đối soát
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <Pager pages={pages} label="hoàn tiền" />
    </Panel>
  );
}

/** Không tự tải lại: mỗi lần xem tiến độ server ghi một dòng nhật ký. */
function BatchProgress({ id }: { id: string }) {
  const batch = useRefundBatch(id);
  return (
    <QueryState query={batch}>
      {(data) => (
        <div
          role="status"
          className="flex flex-wrap items-center gap-4 rounded-[0.875rem] border-l-[6px] border-emphasis bg-accent px-5 py-4 text-accent-foreground"
        >
          <b>
            {`Đã hoàn ${data.succeeded}/${data.total} đơn · đang xử lý ${data.pending} · lỗi ${data.needs_manual}`}
          </b>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={batch.isFetching}
            onClick={() => void batch.refetch()}
          >
            Cập nhật
          </Button>
        </div>
      )}
    </QueryState>
  );
}
