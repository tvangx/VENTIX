import { Bell, CheckCheck, ChevronRight } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { formatDateTime } from "@/lib/catalog/format";
import { useMarkAllRead, useMarkRead, useNotifications } from "@/lib/notifications";
import { cn } from "@/lib/utils";
import { Alert } from "@/components/ui/alert";

const PREVIEW = 6;

/**
 * Chuông thông báo: bấm mở danh sách thả xuống ngay dưới header; bấm một thông báo thì tới trang
 * liên quan (vé của tôi, đơn hàng, sàn bán lại…) theo `link` server trả về.
 */
export function NotificationBell() {
  const notifications = useNotifications();
  const markAllRead = useMarkAllRead();
  const markRead = useMarkRead();
  const items = notifications.data ?? [];
  const unread = items.filter((item) => !item.read).length;
  const location = useLocation();
  // Danh sách gắn với trang lúc mở: đổi trang (bấm vào thông báo) thì tự đóng.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === location.pathname;
  const panelId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpenOn(null);
      buttonRef.current?.focus();
    };
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpenOn(null);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={unread > 0 ? `Thông báo, ${unread} chưa đọc` : "Thông báo"}
        onClick={() => setOpenOn(open ? null : location.pathname)}
        className={cn(
          "group relative inline-flex size-11 cursor-pointer items-center justify-center rounded-full outline-none transition-colors hover:bg-stage-foreground/10 hover:text-stage-emphasis focus-visible:ring-[3px] focus-visible:ring-stage-emphasis/70",
          open && "bg-stage-foreground/10 text-stage-emphasis",
        )}
      >
        <Bell
          aria-hidden="true"
          className={cn(
            "size-5 transition-transform group-hover:-rotate-12",
            unread > 0 &&
              "animate-[bell-ring_2.4s_ease-in-out_infinite] motion-reduce:animate-none",
          )}
        />
        {unread > 0 ? (
          <span
            aria-hidden="true"
            className="absolute top-0.5 right-0.5 min-w-5 rounded-full bg-primary px-1 text-center text-xs leading-5 font-bold text-primary-foreground ring-2 ring-stage"
          >
            {unread > 99 ? "99+" : unread}
          </span>
        ) : null}
      </button>

      <div
        id={panelId}
        role="region"
        aria-label="Danh sách thông báo"
        hidden={!open}
        className="animate-[pop-in_160ms_ease-out] fixed inset-x-3 top-[4.25rem] z-50 overflow-hidden rounded-[1.25rem] border-2 border-foreground/10 bg-card text-card-foreground shadow-[0_24px_60px_-20px_rgb(0_0_0/0.45)] motion-reduce:animate-none md:absolute md:inset-x-auto md:top-full md:right-0 md:mt-3 md:w-[25rem]"
      >
        <div className="flex items-center justify-between gap-3 border-b border-foreground/10 px-5 py-4">
          <b className="text-lg">Thông báo</b>
          {unread > 0 ? (
            <button
              type="button"
              disabled={markAllRead.isPending}
              onClick={() => markAllRead.mutate()}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-3 text-sm font-bold text-link outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/60 disabled:opacity-60"
            >
              <CheckCheck aria-hidden="true" className="size-4" />
              Đánh dấu đã đọc
            </button>
          ) : null}
        </div>
        {markAllRead.isError ? (
          <div className="px-4 pt-3">
            <Alert tone="error">Chưa đánh dấu được. Hãy thử lại.</Alert>
          </div>
        ) : null}
        {notifications.isPending ? (
          <p role="status" className="m-0 px-5 py-6 text-muted-foreground">
            Đang tải thông báo…
          </p>
        ) : notifications.isError && !notifications.data ? (
          <div className="px-4 py-4">
            <Alert tone="error">Chưa tải được thông báo.</Alert>
          </div>
        ) : items.length === 0 ? (
          <p className="m-0 px-5 py-8 text-center text-muted-foreground">Chưa có thông báo nào.</p>
        ) : (
          <ul
            aria-label="Thông báo mới"
            className="m-0 flex max-h-[min(26.25rem,60vh)] list-none flex-col overflow-y-auto p-2"
          >
            {items.slice(0, PREVIEW).map((item) => (
              <li key={item.id}>
                <Link
                  to={item.link}
                  onClick={() => {
                    if (!item.read) markRead.mutate(item.id);
                  }}
                  className="group/item flex items-start gap-3 rounded-[0.875rem] px-3 py-3 text-inherit no-underline outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/60"
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "mt-2 size-2.5 shrink-0 rounded-full",
                      item.read ? "bg-transparent" : "bg-primary",
                    )}
                  />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <b className={cn("leading-snug", item.read && "font-semibold")}>
                      {item.title}
                      {item.read ? null : <span className="sr-only"> (chưa đọc)</span>}
                    </b>
                    <span className="line-clamp-2 text-sm text-muted-foreground">{item.body}</span>
                    <span className="text-xs text-muted-foreground">
                      {formatDateTime(item.created_at)}
                    </span>
                  </span>
                  <ChevronRight
                    aria-hidden="true"
                    className="mt-1 size-4 shrink-0 text-muted-foreground transition-transform group-hover/item:translate-x-0.5"
                  />
                </Link>
              </li>
            ))}
          </ul>
        )}
        <Link
          to="/notifications"
          className="block border-t border-foreground/10 px-5 py-3.5 text-center font-bold text-link no-underline outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/60"
        >
          Xem tất cả thông báo
        </Link>
      </div>
    </div>
  );
}
