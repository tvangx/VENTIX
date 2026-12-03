import { Bell } from "lucide-react";
import { Link } from "react-router-dom";
import { useNotifications } from "@/lib/notifications";

export function NotificationBell() {
  const unread = useNotifications().data?.filter((item) => !item.read).length ?? 0;
  return (
    <Link
      to="/notifications"
      aria-label={unread > 0 ? `Thông báo, ${unread} chưa đọc` : "Thông báo"}
      className="relative inline-flex size-11 items-center justify-center rounded-full outline-none hover:text-stage-emphasis focus-visible:ring-[3px] focus-visible:ring-stage-emphasis/70"
    >
      <Bell aria-hidden="true" className="size-5" />
      {unread > 0 ? (
        <span
          aria-hidden="true"
          className="absolute top-0.5 right-0.5 min-w-5 rounded-full bg-tier-1 px-1 text-center text-xs leading-5 font-bold text-tier-1-foreground"
        >
          {unread}
        </span>
      ) : null}
    </Link>
  );
}
