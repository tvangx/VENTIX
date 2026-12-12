import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Badge, EmptyState, Panel } from "@/components/ui/panel";
import { toProblem } from "@/lib/api";
import {
  useOpenPaymentDiscrepancies,
  useReconciliationDiscrepancies,
  useReconciliationRuns,
  useRunReconciliation,
  type ReconciliationDiscrepancy,
  type ReconciliationRun,
} from "@/lib/admin";
import { formatDateTime, formatVnd } from "@/lib/catalog/format";
import { financeErrorMessage, useFinanceDiscrepancies, vnd } from "@/lib/finance/payouts";

// Đối soát với cổng thanh toán (payment-service, ADR-0031): hệ thống hỏi cổng về các giao dịch còn
// PENDING; trạng thái khớp thì tự áp dụng, số tiền lệch hoặc không thấy giao dịch thì để Admin xử lý tay.

const RUN_STATUS: Record<NonNullable<ReconciliationRun["status"]>, string> = {
  RUNNING: "Đang chạy",
  COMPLETED: "Hoàn tất",
  ABORTED: "Bị hủy",
};

const KIND_LABELS: Record<string, string> = {
  STATUS_MISMATCH: "Lệch trạng thái",
  AMOUNT_MISMATCH: "Lệch số tiền",
  NOT_FOUND_AT_GATEWAY: "Cổng không có giao dịch",
  GATEWAY_ATTENTION: "Cổng cần chú ý",
};

const RUN_ERRORS: Record<string, string> = {
  RECONCILIATION_RUNNING: "Đang có một đợt đối soát chạy. Chờ đợt đó xong rồi thử lại.",
  FORBIDDEN:
    "Chỉ Admin toàn sàn mới chạy được đối soát cổng thanh toán (tài khoản này gắn với một ban tổ chức).",
};

function runErrorMessage(error: unknown): string {
  const problem = toProblem(error);
  if (problem?.code === "RECONCILIATION_RATE_LIMITED") {
    const wait = Number(problem.retry_after_seconds);
    return Number.isFinite(wait) && wait > 0
      ? `Vừa chạy đối soát xong. Thử lại sau khoảng ${Math.ceil(wait)} giây.`
      : "Vừa chạy đối soát xong. Thử lại sau ít phút.";
  }
  return (problem && RUN_ERRORS[problem.code]) ?? "Lỗi: chưa chạy được đối soát. Thử lại nhé.";
}

export function GatewayReconciliation() {
  const runs = useReconciliationRuns();
  const run = useRunReconciliation();
  const rows = runs.data?.pages.flatMap((page) => page.items) ?? [];
  const [openId, setOpenId] = useState<string>();
  return (
    <Panel
      title="Đối soát với cổng thanh toán"
      description="Hỏi cổng về các giao dịch còn chờ thanh toán quá lâu. Trạng thái khớp thì tự áp dụng; lệch số tiền hoặc cổng không có giao dịch thì cần xử lý tay."
      actions={
        <Button type="button" disabled={run.isPending} onClick={() => run.mutate()}>
          {run.isPending ? "Đang gửi…" : "Chạy đối soát"}
        </Button>
      }
    >
      {run.isError ? <Alert>{runErrorMessage(run.error)}</Alert> : null}
      {run.isSuccess ? (
        <Alert tone="success">Đã bắt đầu đối soát. Kết quả hiện ở danh sách bên dưới.</Alert>
      ) : null}
      {runs.isPending ? (
        <p role="status" className="m-0">
          Đang tải…
        </p>
      ) : runs.isError ? (
        <Alert
          action={
            <Button type="button" variant="paper" size="sm" onClick={() => void runs.refetch()}>
              Thử lại
            </Button>
          }
        >
          {toProblem(runs.error)?.code === "FORBIDDEN"
            ? RUN_ERRORS.FORBIDDEN
            : "Lỗi: chưa tải được các đợt đối soát."}
        </Alert>
      ) : rows.length === 0 ? (
        <EmptyState>Chưa có đợt đối soát nào.</EmptyState>
      ) : (
        <ul aria-label="Các đợt đối soát cổng" className="m-0 flex list-none flex-col gap-3 p-0">
          {rows.map((item) => (
            <li
              key={item.id}
              className="flex flex-col gap-3 rounded-[1rem] border border-foreground/12 p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="flex flex-col">
                  <b>
                    {item.trigger === "MANUAL" ? "Chạy tay" : "Theo lịch"} ·{" "}
                    {item.run_at ? formatDateTime(item.run_at) : "—"}
                  </b>
                  <span className="text-sm text-muted-foreground">
                    Quét {item.scanned ?? 0} · khớp {item.matched ?? 0} · lệch{" "}
                    {item.mismatched ?? 0} · đã áp dụng {item.applied ?? 0} · lỗi{" "}
                    {item.errored ?? 0}
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  <Badge tone={item.status === "COMPLETED" ? "positive" : "neutral"}>
                    {item.status ? RUN_STATUS[item.status] : "—"}
                  </Badge>
                  {item.id && (item.mismatched ?? 0) > 0 ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-expanded={openId === item.id}
                      onClick={() => setOpenId(openId === item.id ? undefined : item.id)}
                    >
                      {openId === item.id ? "Ẩn chênh lệch" : "Xem chênh lệch"}
                    </Button>
                  ) : null}
                </span>
              </div>
              {item.id && openId === item.id ? <RunDiscrepancies runId={item.id} /> : null}
            </li>
          ))}
        </ul>
      )}
      {runs.hasNextPage ? (
        <Button
          type="button"
          variant="outline"
          className="self-center"
          disabled={runs.isFetchingNextPage}
          onClick={() => void runs.fetchNextPage()}
        >
          Xem thêm
        </Button>
      ) : null}
    </Panel>
  );
}

function RunDiscrepancies({ runId }: { runId: string }) {
  const list = useReconciliationDiscrepancies(runId);
  const rows = list.data?.pages.flatMap((page) => page.items) ?? [];
  if (list.isPending) return <p role="status">Đang tải chênh lệch…</p>;
  if (list.isError) return <Alert>Lỗi: chưa tải được chênh lệch của đợt này.</Alert>;
  if (rows.length === 0) return <EmptyState>Đợt này không có chênh lệch.</EmptyState>;
  return (
    <>
      <ul aria-label="Chênh lệch của đợt" className="m-0 flex list-none flex-col gap-2 p-0">
        {rows.map((row) => (
          <DiscrepancyRow key={row.id} row={row} />
        ))}
      </ul>
      {list.hasNextPage ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="self-center"
          onClick={() => void list.fetchNextPage()}
        >
          Xem thêm chênh lệch
        </Button>
      ) : null}
    </>
  );
}

function DiscrepancyRow({ row }: { row: ReconciliationDiscrepancy }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 rounded-[0.75rem] bg-field px-3 py-2.5 text-[0.9375rem]">
      <span className="flex flex-col">
        <b>
          {KIND_LABELS[row.kind ?? ""] ?? row.kind} · {row.provider}
        </b>
        <span className="text-sm text-muted-foreground">
          {row.purpose === "RESALE" ? "Đơn resale" : "Đơn"}{" "}
          <span className="font-mono">{row.order_id ?? row.resale_order_id ?? "—"}</span>
          {" · "}hệ thống {row.local_status} · cổng {row.gateway_status}
        </span>
      </span>
      <span className="ml-auto flex flex-col items-end tabular-nums">
        <span>Hệ thống {formatVnd(vnd(row.local_amount_vnd))}</span>
        <span>
          Cổng {row.gateway_amount_vnd == null ? "—" : formatVnd(vnd(row.gateway_amount_vnd))}
        </span>
        <Badge tone={row.resolution === "APPLIED" ? "positive" : "strong"}>
          {row.resolution === "APPLIED" ? "Đã áp dụng" : "Cần xử lý tay"}
        </Badge>
      </span>
    </li>
  );
}

/** Chênh lệch payment còn mở, gom từ mọi đợt đối soát (mỗi giao dịch + loại lệch một dòng). */
export function OpenPaymentDiscrepancies() {
  const list = useOpenPaymentDiscrepancies();
  const rows = list.data ?? [];
  return (
    <Panel
      title="Chênh lệch với cổng thanh toán"
      description="Giao dịch đối soát thấy không khớp và chưa tự áp dụng được, gom từ mọi đợt. Kiểm tra với cổng rồi xử lý tay."
    >
      {list.isPending ? (
        <p role="status" className="m-0">
          Đang gom chênh lệch từ các đợt đối soát…
        </p>
      ) : list.isError ? (
        <Alert
          action={
            <Button type="button" variant="paper" size="sm" onClick={() => void list.refetch()}>
              Thử lại
            </Button>
          }
        >
          {toProblem(list.error)?.code === "FORBIDDEN"
            ? RUN_ERRORS.FORBIDDEN
            : "Lỗi: chưa tải được chênh lệch với cổng. Không có nghĩa là không còn chênh lệch nào."}
        </Alert>
      ) : rows.length === 0 ? (
        <EmptyState>Không có chênh lệch nào với cổng đang mở.</EmptyState>
      ) : (
        <ul
          aria-label="Chênh lệch cổng thanh toán"
          className="m-0 flex list-none flex-col gap-2 p-0"
        >
          {rows.map((row) => (
            <DiscrepancyRow key={row.id} row={row} />
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** Chênh lệch sổ cái: hoàn tiền không khớp số tiền đơn,… Hệ thống không tự đảo bút toán. */
export function FinanceDiscrepancies() {
  const list = useFinanceDiscrepancies();
  const rows = list.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <Panel
      title="Chênh lệch sổ cái"
      description="Các khoản hệ thống phát hiện không khớp, ví dụ hoàn tiền khác số tiền đơn. Hệ thống không tự đảo bút toán: kiểm tra rồi xử lý tay."
    >
      {list.isPending ? (
        <p role="status" className="m-0">
          Đang tải…
        </p>
      ) : list.isError ? (
        <Alert
          action={
            <Button type="button" variant="paper" size="sm" onClick={() => void list.refetch()}>
              Thử lại
            </Button>
          }
        >
          {financeErrorMessage(list.error)}
        </Alert>
      ) : rows.length === 0 ? (
        <EmptyState>Không có chênh lệch sổ cái nào.</EmptyState>
      ) : (
        <ul aria-label="Chênh lệch tài chính" className="m-0 flex list-none flex-col gap-3 p-0">
          {rows.map((row) => (
            <li
              key={row.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-[1rem] border border-foreground/12 p-4"
            >
              <span className="flex flex-col">
                <b>Hoàn tiền không khớp số tiền đơn</b>
                <span className="text-sm text-muted-foreground">
                  {row.resource_type === "order" ? "Đơn" : row.resource_type}{" "}
                  <span className="font-mono">{row.resource_id}</span> ·{" "}
                  {formatDateTime(row.created_at)}
                </span>
              </span>
              <span className="flex flex-col items-end tabular-nums">
                <span>
                  Kỳ vọng {row.expected_vnd == null ? "—" : formatVnd(vnd(row.expected_vnd))}
                </span>
                <span>
                  Nhận được {row.received_vnd == null ? "—" : formatVnd(vnd(row.received_vnd))}
                </span>
              </span>
            </li>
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
    </Panel>
  );
}
