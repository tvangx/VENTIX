import { Alert } from "@/components/ui/alert";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { PagedList } from "@/components/ui/paged-list";
import { formatDateTime } from "@/lib/catalog/format";
import { useMarkAllRead, useMarkRead, useNotifications } from "@/lib/notifications";
import { cn } from "@/lib/utils";

export function NotificationsPage() {
  const notifications = useNotifications();
  const markAllRead = useMarkAllRead();
  const markRead = useMarkRead();
  const items = notifications.data ?? [];
  return (
    <div className="mx-auto flex max-w-page flex-col items-start gap-8 px-4 py-8 md:px-8 md:py-12 xl:px-16">
      <div className="flex w-full flex-wrap items-end justify-between gap-4">
        <h1 className="m-0 text-[2.5rem] leading-[0.9] font-extrabold tracking-[-0.055em] md:text-[3.5rem]">
          Thông <span className="font-serif font-medium text-emphasis italic">báo</span>
        </h1>
        {items.some((item) => !item.read) ? (
          <Button
            type="button"
            variant="outline"
            disabled={markAllRead.isPending}
            onClick={() => markAllRead.mutate()}
          >
            Đánh dấu đã đọc
          </Button>
        ) : null}
      </div>
      {markAllRead.isError ? <Alert>Lỗi: chưa đánh dấu được. Hãy thử lại.</Alert> : null}
      {notifications.isPending ? (
        <p role="status" className="m-0">
          Đang tải thông báo…
        </p>
      ) : notifications.isError && !notifications.data ? (
        <>
          <Alert>Lỗi: chưa tải được thông báo.</Alert>
          <Button type="button" onClick={() => void notifications.refetch()}>
            Thử lại
          </Button>
        </>
      ) : items.length === 0 ? (
        <p className="m-0 text-lg">Chưa có thông báo nào.</p>
      ) : (
        <PagedList items={items} label="thông báo">
          {(visible) => (
            <ul aria-label="Thông báo" className="m-0 flex w-full list-none flex-col gap-3 p-0">
              {visible.map((item) => (
                <li key={item.id}>
                  <Link
                    to={item.link}
                    onClick={() => {
                      if (!item.read) markRead.mutate(item.id);
                    }}
                    className={cn(
                      "lift flex flex-col gap-1 rounded-[1.125rem] border px-5 py-4 no-underline outline-none focus-visible:ring-4 focus-visible:ring-ring",
                      item.read
                        ? "border-foreground/12 bg-card text-card-foreground"
                        : "border-transparent bg-tier-1 text-tier-1-foreground",
                    )}
                  >
                    <b className="text-xl">
                      {item.title}
                      {item.read ? null : <span className="sr-only"> (chưa đọc)</span>}
                    </b>
                    <span>{item.body}</span>
                    <span className="text-sm">{formatDateTime(item.created_at)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </PagedList>
      )}
    </div>
  );
}
