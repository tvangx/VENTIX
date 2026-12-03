import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useAuditLog } from "@/lib/admin";
import { formatDateTime } from "@/lib/catalog/format";
import { AdminPage, QueryState } from "./admin-layout";

const PAGE = 100;

export function AdminAuditPage() {
  const [count, setCount] = useState(PAGE);
  return (
    <AdminPage title="Nhật ký" emphasis="thao tác">
      <QueryState query={useAuditLog(count)}>
        {({ chain, rows, hasMore }) => (
          <>
            <p role={chain.ok ? undefined : "alert"} className="m-0 font-bold">
              {chain.ok
                ? "Nhật ký nguyên vẹn, chưa bị sửa."
                : `Cảnh báo: nhật ký đã bị sửa từ dòng ${chain.first_broken_id}.`}
            </p>
            <ol aria-label="Nhật ký" className="m-0 list-none bg-card p-0 text-card-foreground">
              {rows.map((row) => (
                <li
                  key={row.id}
                  className="border-b-2 border-dashed border-border px-5 py-3 break-words last:border-0"
                >
                  <b>{row.action}</b> · {formatDateTime(row.created_at)}
                  <br />
                  <span className="text-sm">
                    {row.resource_type} {row.resource_id} · người thực hiện{" "}
                    {row.actor_id ?? "hệ thống"}
                  </span>
                </li>
              ))}
            </ol>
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
