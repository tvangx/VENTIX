import {
  Building2,
  CalendarCheck,
  Inbox,
  Banknote,
  Landmark,
  Scale,
  Ticket,
  ScrollText,
  Undo2,
  Users,
  Wallet,
} from "lucide-react";
import { Alert } from "@/components/ui/alert";
import type { ReactNode } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { Outlet } from "react-router-dom";
import { ConsoleShell } from "@/components/layout/console-shell";
import { Button } from "@/components/ui/button";
import { useMe } from "@/lib/auth/auth-api";
import { useDemoToolsEnabled } from "@/lib/money-flow-demo";

const NAV = [
  ["/admin/events", "Duyệt sự kiện", CalendarCheck],
  ["/admin/organizers", "Duyệt ban tổ chức", Building2],
  ["/admin/users", "Người dùng", Users],
  ["/admin/finance", "Tài chính", Wallet],
  ["/admin/payouts", "Quyết toán", Landmark],
  ["/admin/resale-payouts", "Payout resale", Ticket],
  ["/admin/reconciliation", "Đối soát", Scale],
  ["/admin/refunds", "Hoàn tiền", Undo2],
  ["/admin/audit", "Nhật ký", ScrollText],
  ["/admin/dlq", "Tin lỗi", Inbox],
] as const;

/** Chỉ hiện khi payment chạy cổng giả và bật công cụ demo (ADR-0035); ẩn hẳn ở vnpay/production. */
const DEMO_NAV = [["/admin/money-flow", "Luồng tiền (demo)", Banknote]] as const;

/** Khu quản trị (V-105 `Admin-D`/`Admin-M`). Server kiểm tra quyền ở từng API. */
export function AdminLayout() {
  const me = useMe();
  const isAdmin = me.data?.roles.includes("ADMIN") ?? false;
  const demoTools = useDemoToolsEnabled();
  return (
    <ConsoleShell
      label="Quản trị"
      tagline="phòng điều hành"
      tone="bg-[#11804a]"
      items={isAdmin ? (demoTools ? [...NAV, ...DEMO_NAV] : NAV) : []}
    >
      {isAdmin ? (
        <Outlet />
      ) : (
        <QueryState query={me}>
          {() => <h1 className="m-0 text-4xl font-extrabold">Bạn không có quyền quản trị</h1>}
        </QueryState>
      )}
    </ConsoleShell>
  );
}

export function AdminPage({
  title,
  emphasis,
  description,
  children,
}: {
  title: string;
  emphasis: string;
  description?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex w-full flex-col gap-6">
      <div className="flex flex-col gap-2 border-b border-foreground/10 pb-5">
        <h1 className="m-0 text-5xl leading-[0.9] font-extrabold tracking-[-0.05em] md:text-[3.75rem]">
          {title} <span className="font-serif font-medium text-emphasis italic">{emphasis}</span>
        </h1>
        {description ? (
          <p className="m-0 max-w-[65ch] text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {children}
    </section>
  );
}

/** Đang tải / lỗi kèm nút thử lại / nội dung. */
export function QueryState<T>({
  query,
  children,
}: {
  query: UseQueryResult<T>;
  children: (data: T) => ReactNode;
}) {
  if (query.data !== undefined) return children(query.data);
  if (query.isPending) {
    return (
      <p role="status" className="m-0">
        Đang tải…
      </p>
    );
  }
  return (
    <Alert
      action={
        <Button type="button" variant="paper" size="sm" onClick={() => void query.refetch()}>
          Thử lại
        </Button>
      }
    >
      Lỗi: chưa tải được dữ liệu.
    </Alert>
  );
}

export function ActionError({ show }: { show: boolean }) {
  return show ? (
    <Alert>Lỗi: chưa thực hiện được. Dữ liệu đã được tải lại, hãy kiểm tra rồi thử lại.</Alert>
  ) : null;
}
