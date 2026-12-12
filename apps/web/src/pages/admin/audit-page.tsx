import { Alert } from "@/components/ui/alert";
import { Panel } from "@/components/ui/panel";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { DEFAULT_PAGE_SIZE, Pagination, type PageSize } from "@/components/ui/pagination";
import { useAuditLog, type AuditFilters } from "@/lib/admin";
import { formatDateTime } from "@/lib/catalog/format";
import { AdminPage, QueryState } from "./admin-layout";

// Nhật ký thao tác: lọc theo thao tác / loại đối tượng (lọc ở server), mở từng dòng để xem trạng thái
// trước / sau và mã băm (rút gọn). Chia trang 10/20/50 dòng.

/** Giá trị lọc: chỉ chọn trong danh sách (không vừa gõ vừa chọn). */
const ACTIONS = [
  "ORGANIZER_APPROVED",
  "ORGANIZER_REJECTED",
  "EVENT_APPROVED",
  "EVENT_REJECTED",
  "PAYOUT_APPROVED",
  "PAYOUT_PAID",
  "PAYOUT_BANK_DETAILS_VIEWED",
  "USER_LOCKED",
  "USER_UNLOCKED",
];
const RESOURCES = ["organizer", "event", "payout", "order", "refund", "user", "dead_letter"];

function json(value: unknown): string {
  return value == null ? "(không có)" : JSON.stringify(value, null, 2);
}

export function AdminAuditPage() {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<PageSize>(DEFAULT_PAGE_SIZE);
  const [filters, setFilters] = useState<AuditFilters>({ action: "", resource_type: "" });
  const [draft, setDraft] = useState<AuditFilters>(filters);

  const apply = (event: FormEvent) => {
    event.preventDefault();
    setPage(1);
    setFilters({ action: draft.action.trim(), resource_type: draft.resource_type.trim() });
  };

  return (
    <AdminPage title="Nhật ký" emphasis="thao tác">
      <form
        role="search"
        aria-label="Lọc nhật ký"
        onSubmit={apply}
        className="flex flex-col gap-3 lg:flex-row lg:items-end"
      >
        <label className="flex flex-col gap-1.5 text-sm font-semibold">
          Thao tác
          <select
            value={draft.action}
            onChange={(e) => setDraft({ ...draft, action: e.target.value })}
            className="h-11 w-full max-w-full cursor-pointer truncate rounded-full border-2 border-foreground/15 bg-card px-4 text-base outline-none focus-visible:border-emphasis lg:w-auto lg:min-w-[16rem] lg:max-w-[20rem]"
          >
            <option value="">Mọi thao tác</option>
            {ACTIONS.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-semibold">
          Loại đối tượng
          <select
            value={draft.resource_type}
            onChange={(e) => setDraft({ ...draft, resource_type: e.target.value })}
            className="h-11 w-full max-w-full cursor-pointer truncate rounded-full border-2 border-foreground/15 bg-card px-4 text-base outline-none focus-visible:border-emphasis lg:w-auto lg:min-w-[12rem] lg:max-w-[20rem]"
          >
            <option value="">Mọi loại</option>
            {RESOURCES.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit" size="sm" className="h-11 self-start lg:self-auto">
          Lọc
        </Button>
      </form>
      <QueryState query={useAuditLog(filters)}>
        {({ chain, rows: all }) => {
          const totalPages = Math.max(1, Math.ceil(all.length / pageSize));
          const current = Math.min(page, totalPages);
          const rows = all.slice((current - 1) * pageSize, current * pageSize);
          return (
            <>
              {chain.ok ? (
                <Alert tone="success">Nhật ký nguyên vẹn, chưa bị sửa.</Alert>
              ) : (
                <Alert tone="warning">
                  {`Cảnh báo: nhật ký đã bị sửa từ dòng ${chain.first_broken_id}.`}
                </Alert>
              )}
              {rows.length === 0 ? (
                <p className="m-0 text-muted-foreground">Không có dòng nào khớp bộ lọc.</p>
              ) : (
                <Panel bodyClassName="p-0 md:p-0">
                  <ol aria-label="Nhật ký" className="m-0 list-none p-0">
                    {rows.map((row) => (
                      <li
                        key={row.id}
                        className="border-b border-foreground/10 break-words last:border-0 odd:bg-foreground/[0.02]"
                      >
                        <details>
                          <summary className="grid cursor-pointer list-none gap-1 px-5 py-3 transition-colors outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/60 focus-visible:ring-inset lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1.6fr)] lg:gap-4 [&::-webkit-details-marker]:hidden">
                            <b>{row.action}</b>
                            <span className="text-sm text-muted-foreground lg:text-base lg:text-foreground">
                              {formatDateTime(row.created_at)}
                            </span>
                            <span className="text-sm">
                              {row.resource_type}{" "}
                              <span className="font-mono">{row.resource_id}</span> · người thực hiện{" "}
                              {row.actor_id ?? "hệ thống"}
                            </span>
                          </summary>
                          <div className="grid gap-3 px-5 pb-4 lg:grid-cols-2">
                            <div className="flex flex-col gap-1">
                              <b className="text-sm">Trước</b>
                              <pre className="m-0 max-h-60 overflow-auto rounded-[0.625rem] bg-field p-3 font-mono text-xs whitespace-pre-wrap">
                                {json(row.before_state)}
                              </pre>
                            </div>
                            <div className="flex flex-col gap-1">
                              <b className="text-sm">Sau</b>
                              <pre className="m-0 max-h-60 overflow-auto rounded-[0.625rem] bg-field p-3 font-mono text-xs whitespace-pre-wrap">
                                {json(row.after_state)}
                              </pre>
                            </div>
                            <p className="m-0 font-mono text-xs text-muted-foreground lg:col-span-2">
                              Băm {row.hash.slice(0, 16)}… · trước đó {row.prev_hash.slice(0, 16)}…
                            </p>
                          </div>
                        </details>
                      </li>
                    ))}
                  </ol>
                </Panel>
              )}
              {all.length > 0 ? (
                <Pagination
                  label="Phân trang nhật ký"
                  page={current}
                  totalPages={totalPages}
                  pageSize={pageSize}
                  onPageChange={setPage}
                  onPageSizeChange={(size) => {
                    setPageSize(size);
                    setPage(1);
                  }}
                />
              ) : null}
            </>
          );
        }}
      </QueryState>
    </AdminPage>
  );
}
