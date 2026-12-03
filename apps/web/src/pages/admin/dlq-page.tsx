import { Button } from "@/components/ui/button";
import { useDeadLetters, useReplay } from "@/lib/admin";
import { formatDateTime } from "@/lib/catalog/format";
import { ActionError, AdminPage, QueryState } from "./admin-layout";

export function AdminDlqPage() {
  const replay = useReplay();
  return (
    <AdminPage title="Tin" emphasis="lỗi">
      <p className="m-0">Tin nhắn giữa các dịch vụ chưa xử lý được (DLQ).</p>
      <ActionError show={replay.isError} />
      <QueryState query={useDeadLetters()}>
        {(items) =>
          items.length === 0 ? (
            <p className="m-0 text-lg">Không có tin lỗi nào.</p>
          ) : (
            <ul aria-label="Tin lỗi" className="m-0 flex list-none flex-col gap-3 p-0">
              {items.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 bg-card px-5 py-4 text-card-foreground"
                >
                  <span className="min-w-0 flex-1 basis-60 break-words">
                    <b>{item.original_topic}</b> · {formatDateTime(item.created_at)}
                    <br />
                    {item.error}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={replay.isPending || item.status !== "PENDING"}
                    onClick={() => replay.mutate(item.id)}
                  >
                    {item.status === "PENDING" ? "Phát lại" : "Đang phát lại"}
                  </Button>
                </li>
              ))}
            </ul>
          )
        }
      </QueryState>
    </AdminPage>
  );
}
