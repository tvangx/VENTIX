import type { ReactNode } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { Outlet } from "react-router-dom";
import { ConsoleShell } from "@/components/layout/console-shell";
import { Button } from "@/components/ui/button";
import { useMe } from "@/lib/auth/auth-api";

const NAV = [
  ["/admin/events", "Duyệt sự kiện"],
  ["/admin/organizers", "Duyệt ban tổ chức"],
  ["/admin/refunds", "Hoàn tiền"],
  ["/admin/audit", "Nhật ký"],
  ["/admin/dlq", "Tin lỗi"],
] as const;

/** Khu quản trị (V-105 `Admin-D`/`Admin-M`). Server kiểm tra quyền ở từng API. */
export function AdminLayout() {
  const me = useMe();
  const isAdmin = me.data?.roles.includes("ADMIN") ?? false;
  return (
    <ConsoleShell
      label="Quản trị"
      tagline="phòng điều hành"
      tone="bg-[#11804a]"
      items={isAdmin ? NAV : []}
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
  children,
}: {
  title: string;
  emphasis: string;
  children: ReactNode;
}) {
  return (
    <section className="flex max-w-5xl flex-col gap-8">
      <h1 className="m-0 text-5xl leading-[0.9] font-extrabold tracking-[-0.05em] md:text-[60px]">
        {title} <span className="font-serif font-medium text-emphasis italic">{emphasis}</span>
      </h1>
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
    <div className="flex flex-col items-start gap-3">
      <p role="alert" className="m-0 font-bold">
        Lỗi: chưa tải được dữ liệu.
      </p>
      <Button type="button" variant="outline" onClick={() => void query.refetch()}>
        Thử lại
      </Button>
    </div>
  );
}

export function ActionError({ show }: { show: boolean }) {
  return show ? (
    <p role="alert" className="m-0 font-bold">
      Lỗi: chưa thực hiện được. Dữ liệu đã được tải lại, hãy kiểm tra rồi thử lại.
    </p>
  ) : null;
}
