import { Alert } from "@/components/ui/alert";
import { useQuery } from "@tanstack/react-query";
import {
  CalendarDays,
  ChartColumn,
  DoorOpen,
  Landmark,
  LayoutDashboard,
  MapPin,
  ShoppingBag,
  Users,
} from "lucide-react";
import { Outlet } from "react-router-dom";
import { ConsoleShell, type ConsoleItem } from "@/components/layout/console-shell";
import { Button } from "@/components/ui/button";
import { useMe } from "@/lib/auth/auth-api";
import { exchangeTenantToken, useTenantStore } from "@/lib/organizer/tenant";
import { organizerErrorMessage } from "@/lib/organizer/errors";
import { ApplyOrganizer } from "./apply-organizer";
import type { OrganizerContext } from "./organizer-context";

// Khu "hậu trường" của ban tổ chức (wireframe V-105 `Wizard-D`/`Wizard-M`). Trang con nhận
// organizerId qua Outlet context sau khi đã có token tenant.

const NAV: readonly ConsoleItem[] = [
  ["/organizer/dashboard", "Tổng quan", LayoutDashboard],
  ["/organizer/revenue", "Doanh thu", ChartColumn],
  ["/organizer/payouts", "Quyết toán", Landmark],
  ["/organizer/events", "Sự kiện", CalendarDays],
  ["/organizer/venues", "Địa điểm", MapPin],
  ["/organizer/merch", "Merch và kho", ShoppingBag],
  ["/organizer/staff", "Nhân viên", Users],
  ["/organizer/gates", "Cổng soát vé", DoorOpen],
];

/** Menu hậu trường chỉ hiện khi đã là ban tổ chức (hồ sơ đã được duyệt). */
function Shell({ children, member = false }: { children: React.ReactNode; member?: boolean }) {
  return (
    <ConsoleShell
      label="Ban tổ chức"
      tagline="hậu trường"
      tone="bg-[#1c1c20]"
      home={member ? "/organizer/dashboard" : "/organizer"}
      items={member ? NAV : []}
    >
      {children}
    </ConsoleShell>
  );
}

/** Đã đăng nhập (RequireAuth bọc ngoài). Kiểm tra quyền ban tổ chức rồi đổi token tenant. */
export function OrganizerLayout() {
  const me = useMe();
  const organizerId =
    me.data?.memberships.find((m) => m.role === "ORGANIZER")?.organizer_id ?? null;
  const tenant = useTenantStore((s) => (s.organizerId === organizerId ? s.token : null));
  // Đổi token tenant một lần; token hết hạn sau đó do interceptor của organizerHttp đổi lại.
  const epoch = useTenantStore((s) => s.epoch);
  const exchange = useQuery({
    queryKey: ["organizer", "tenant-token", organizerId, epoch],
    queryFn: () => exchangeTenantToken(organizerId ?? ""),
    enabled: organizerId !== null && tenant === null,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
  const error = exchange.error;

  if (me.isPending) {
    return (
      <Shell>
        <p role="status">Đang tải tài khoản…</p>
      </Shell>
    );
  }
  if (me.isError || error) {
    return (
      <Shell>
        <Alert
          action={
            <Button
              variant="paper"
              size="sm"
              onClick={() => {
                if (me.isError) void me.refetch();
                else void exchange.refetch();
              }}
            >
              Thử lại
            </Button>
          }
        >
          {organizerErrorMessage(me.error ?? error)}
        </Alert>
      </Shell>
    );
  }
  if (!organizerId) {
    return (
      <Shell>
        <section className="flex max-w-2xl flex-col items-start gap-4">
          <h1 className="m-0 text-3xl font-extrabold tracking-[-0.04em] md:text-4xl">
            Chưa là ban tổ chức
          </h1>
          <ApplyOrganizer />
        </section>
      </Shell>
    );
  }
  if (!tenant) {
    return (
      <Shell member>
        <p role="status">Đang mở hậu trường…</p>
      </Shell>
    );
  }
  return (
    <Shell member>
      <Outlet context={{ organizerId } satisfies OrganizerContext} />
    </Shell>
  );
}
