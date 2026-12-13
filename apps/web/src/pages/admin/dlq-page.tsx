import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge, EmptyState, Panel } from "@/components/ui/panel";
import { Button } from "@/components/ui/button";
import { PagedList } from "@/components/ui/paged-list";
import { useDeadLetters, useDiscard, useReplay } from "@/lib/admin";
import { formatDateTime } from "@/lib/catalog/format";
import { ActionError, AdminPage, QueryState } from "./admin-layout";

// Tin lỗi (DLQ): phát lại, bỏ qua tin không phát lại được (ví dụ sai schema), xem nội dung tin (giải
// mã base64, chỉ đọc). Mặc định chỉ hiện tin còn chờ xử lý.

const STATUS = {
  PENDING: { label: "Chờ xử lý", tone: "neutral" },
  REPLAY_PENDING: { label: "Đang phát lại", tone: "positive" },
  REPLAYED: { label: "Đã phát lại", tone: "positive" },
  DISCARDED: { label: "Đã bỏ qua", tone: "muted" },
} as const;

/** Giải mã base64 thành chữ; là JSON thì trình bày lại cho dễ đọc. */
function decode(value: string | null | undefined): string {
  if (!value) return "(trống)";
  try {
    const bytes = Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
    const text = new TextDecoder().decode(bytes);
    try {
      return JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      return text;
    }
  } catch {
    return value;
  }
}

export function AdminDlqPage() {
  const replay = useReplay();
  const discard = useDiscard();
  const [showAll, setShowAll] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  return (
    <AdminPage title="Tin" emphasis="lỗi">
      <label className="inline-flex w-fit cursor-pointer items-center gap-2 text-[0.9375rem] font-semibold">
        <input
          type="checkbox"
          checked={showAll}
          onChange={(e) => setShowAll(e.target.checked)}
          className="size-4"
        />
        Hiện cả tin đã phát lại / đã bỏ qua
      </label>
      <ActionError show={replay.isError || discard.isError} />
      <QueryState query={useDeadLetters(showAll)}>
        {(items) =>
          items.length === 0 ? (
            <EmptyState>Không có tin lỗi nào.</EmptyState>
          ) : (
            <PagedList items={items} label="tin lỗi" resetKey={String(showAll)}>
              {(visible) => (
                <ul aria-label="Tin lỗi" className="m-0 flex list-none flex-col gap-3 p-0">
                  {visible.map((item) => {
                    const status = STATUS[item.status];
                    const pending = item.status === "PENDING";
                    return (
                      <Panel
                        as="li"
                        interactive
                        key={item.id}
                        title={<span className="font-mono text-lg">{item.original_topic}</span>}
                        description={formatDateTime(item.created_at)}
                        actions={<Badge tone={status.tone}>{status.label}</Badge>}
                      >
                        <p className="m-0 rounded-[0.75rem] bg-field px-4 py-3 font-mono text-sm break-words">
                          {item.error}
                        </p>
                        <details className="rounded-[0.75rem] border border-foreground/12">
                          <summary className="cursor-pointer rounded-[0.75rem] px-4 py-2.5 text-[0.9375rem] font-bold outline-none focus-visible:ring-[3px] focus-visible:ring-ring/60">
                            Xem nội dung tin
                          </summary>
                          <dl className="m-0 flex flex-col gap-2 px-4 pb-4 text-sm">
                            <dt className="font-semibold">Khóa</dt>
                            <dd className="m-0 font-mono break-all">{decode(item.message_key)}</dd>
                            <dt className="font-semibold">Nội dung</dt>
                            <dd className="m-0">
                              <pre className="m-0 max-h-72 overflow-auto rounded-[0.625rem] bg-field p-3 font-mono text-xs whitespace-pre-wrap break-all">
                                {decode(item.payload)}
                              </pre>
                            </dd>
                            <dt className="font-semibold">Vị trí</dt>
                            <dd className="m-0 font-mono">
                              {item.topic} · phân vùng {item.partition} · offset {item.offset}
                            </dd>
                          </dl>
                        </details>
                        {pending ? (
                          <div className="flex flex-wrap justify-end gap-2">
                            {confirming === item.id ? (
                              <>
                                <Alert tone="warning" className="flex-1">
                                  Bỏ qua thì tin sẽ không bao giờ được xử lý. Chỉ dùng cho tin sai
                                  dữ liệu.
                                </Alert>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="destructive"
                                  disabled={discard.isPending}
                                  onClick={() =>
                                    discard.mutate(item.id, {
                                      onSettled: () => setConfirming(null),
                                    })
                                  }
                                >
                                  Xác nhận bỏ qua
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => setConfirming(null)}
                                >
                                  Không
                                </Button>
                              </>
                            ) : (
                              <>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => setConfirming(item.id)}
                                >
                                  Bỏ qua
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={replay.isPending}
                                  onClick={() => replay.mutate(item.id)}
                                >
                                  Phát lại
                                </Button>
                              </>
                            )}
                          </div>
                        ) : null}
                      </Panel>
                    );
                  })}
                </ul>
              )}
            </PagedList>
          )
        }
      </QueryState>
    </AdminPage>
  );
}
