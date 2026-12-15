import {
  BookOpen,
  Building2,
  CalendarCheck,
  ClipboardCheck,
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
import { ConsoleShell, ConsoleTitle, type ConsoleItem } from "@/components/layout/console-shell";
import { Button } from "@/components/ui/button";
import { useMe } from "@/lib/auth/auth-api";
import { useDemoToolsEnabled } from "@/lib/money-flow-demo";

// Duyệt và tiền gom thành nhóm thả xuống; mở nhóm này thì nhóm kia đóng.
const NAV: readonly ConsoleItem[] = [
  {
    label: "Quản lý",
    icon: ClipboardCheck,
    items: [
      ["/admin/events", "Duyệt sự kiện", CalendarCheck],
      ["/admin/organizers", "Duyệt ban tổ chức", Building2],
    ],
  },
  {
    label: "Tài chính",
    icon: Wallet,
    items: [
      ["/admin/finance", "Tổng quan tài chính", Wallet],
      ["/admin/payouts", "Quyết toán", Landmark],
      ["/admin/refunds", "Hoàn tiền", Undo2],
      ["/admin/resale-payouts", "Payout resale", Ticket],
    ],
  },
  ["/admin/users", "Người dùng", Users],
  ["/admin/kb", "Kho tri thức", BookOpen],
  ["/admin/reconciliation", "Đối soát", Scale],
  ["/admin/audit", "Nhật ký", ScrollText],
  ["/admin/dlq", "Tin lỗi", Inbox],
];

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
      home="/admin"
      items={isAdmin ? (demoTools ? [...NAV, ...DEMO_NAV] : NAV) : []}
    >
      {isAdmin ? (
        <Outlet />
      ) : (
        <QueryState query={me}>
          {() => <h1 className="m-0 text-3xl font-extrabold">Bạn không có quyền quản trị</h1>}
        </QueryState>
      )}
    </ConsoleShell>
  );
}

/** Trang quản trị: tiêu đề nằm ở góc phải header của khung, không có đoạn mô tả. */
export function AdminPage({
  title,
  emphasis,
  children,
}: {
  title: string;
  emphasis: string;
  children: ReactNode;
}) {
  return (
    <section className="flex w-full flex-col gap-5">
      <ConsoleTitle>
        {title} <span className="font-serif font-medium text-emphasis italic">{emphasis}</span>
      </ConsoleTitle>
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
