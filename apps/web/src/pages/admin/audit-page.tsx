import { Alert } from "@/components/ui/alert";
import { Panel } from "@/components/ui/panel";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useAuditLog } from "@/lib/admin";
import { formatDateTime } from "@/lib/catalog/format";
import { AdminPage, QueryState } from "./admin-layout";

const PAGE = 100;

export function AdminAuditPage() {
  const [count, setCount] = useState(PAGE);
  return (
    <AdminPage
      title="Nhật ký"
      emphasis="thao tác"
      description="Mọi thao tác quản trị được ghi thành chuỗi băm; sửa một dòng sẽ làm đứt chuỗi."
    >
      <QueryState query={useAuditLog(count)}>
        {({ chain, rows, hasMore }) => (
          <>
            {chain.ok ? (
              <Alert tone="success">Nhật ký nguyên vẹn, chưa bị sửa.</Alert>
            ) : (
              <Alert tone="warning">
                {`Cảnh báo: nhật ký đã bị sửa từ dòng ${chain.first_broken_id}.`}
              </Alert>
            )}
            <Panel bodyClassName="p-0 md:p-0">
              <div
                aria-hidden="true"
                className="hidden grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1.6fr)] gap-4 border-b border-foreground/10 bg-field px-5 py-2.5 text-xs font-semibold tracking-[0.06em] text-muted-foreground uppercase md:grid"
              >
                <span>Thao tác</span>
                <span>Thời gian</span>
                <span>Đối tượng · người thực hiện</span>
              </div>
              <ol aria-label="Nhật ký" className="m-0 list-none p-0">
                {rows.map((row) => (
                  <li
                    key={row.id}
                    className="grid gap-1 border-b border-foreground/10 px-5 py-3 break-words transition-colors last:border-0 odd:bg-foreground/[0.02] hover:bg-accent md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1.6fr)] md:gap-4"
                  >
                    <b>{row.action}</b>
                    <span className="text-sm text-muted-foreground md:text-base md:text-foreground">
                      {formatDateTime(row.created_at)}
                    </span>
                    <span className="text-sm">
                      {row.resource_type} <span className="font-mono">{row.resource_id}</span> ·
                      người thực hiện {row.actor_id ?? "hệ thống"}
                    </span>
                  </li>
                ))}
              </ol>
            </Panel>
            {hasMore ? (
              <Button
                type="button"
                variant="outline"
                className="self-start"
                onClick={() => setCount(count + PAGE)}
              >
                Xem cũ hơn
              </Button>
            ) : null}
          </>
        )}
      </QueryState>
    </AdminPage>
  );
}
