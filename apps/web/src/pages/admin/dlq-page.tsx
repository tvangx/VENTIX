import { Badge, EmptyState, Panel } from "@/components/ui/panel";
import { Button } from "@/components/ui/button";
import { useDeadLetters, useReplay } from "@/lib/admin";
import { formatDateTime } from "@/lib/catalog/format";
import { ActionError, AdminPage, QueryState } from "./admin-layout";

export function AdminDlqPage() {
  const replay = useReplay();
  return (
    <AdminPage
      title="Tin"
      emphasis="lỗi"
      description="Tin nhắn giữa các dịch vụ chưa xử lý được (DLQ)."
    >
      <ActionError show={replay.isError} />
      <QueryState query={useDeadLetters()}>
        {(items) =>
          items.length === 0 ? (
            <EmptyState>Không có tin lỗi nào.</EmptyState>
          ) : (
            <ul aria-label="Tin lỗi" className="m-0 flex list-none flex-col gap-3 p-0">
              {items.map((item) => (
                <Panel
                  as="li"
                  interactive
                  key={item.id}
                  title={<span className="font-mono text-lg">{item.original_topic}</span>}
                  description={formatDateTime(item.created_at)}
                  actions={
                    <Badge tone={item.status === "PENDING" ? "neutral" : "positive"}>
                      {item.status === "PENDING" ? "Chờ xử lý" : "Đang phát lại"}
                    </Badge>
                  }
                >
                  <p className="m-0 rounded-[12px] bg-field px-4 py-3 font-mono text-sm break-words">
                    {item.error}
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="self-end"
                    disabled={replay.isPending || item.status !== "PENDING"}
                    onClick={() => replay.mutate(item.id)}
                  >
                    {item.status === "PENDING" ? "Phát lại" : "Đang phát lại"}
                  </Button>
                </Panel>
              ))}
            </ul>
          )
        }
      </QueryState>
    </AdminPage>
  );
}
