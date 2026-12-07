import type { ReactNode } from "react";
import { ArrowLeft, ArrowRight, type LucideIcon } from "lucide-react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { useMe } from "@/lib/auth/auth-api";
import { cn } from "@/lib/utils";

const navClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    "flex items-center gap-2.5 rounded-full px-4 py-3 font-semibold whitespace-nowrap no-underline outline-none transition-[background-color,color,transform] duration-200 focus-visible:ring-[3px] focus-visible:ring-[#a7e8c5]",
    isActive
      ? "bg-[#a7e8c5] text-[#1c1c20] shadow-[0_8px_20px_-12px_rgb(0_0_0/0.6)]"
      : "text-[#f4f4f5] hover:bg-white/10",
  );

/** Người vừa là ban tổ chức vừa là admin: lối sang khu còn lại. */
function useSwitchTarget(pathname: string): { to: string; label: string } | null {
  const me = useMe().data;
  if (!me) return null;
  const organizer = me.memberships.some((m) => m.role === "ORGANIZER");
  const admin = me.roles.includes("ADMIN");
  if (pathname.startsWith("/admin") && organizer)
    return { to: "/organizer", label: "Sang hậu trường" };
  if (pathname.startsWith("/organizer") && admin) return { to: "/admin", label: "Sang quản trị" };
  return null;
}

/** Khung khu làm việc (V-105 `Wizard`, `Admin`): thanh bên đậm màu, nội dung nền sáng. */
export function ConsoleShell({
  label,
  tagline,
  tone,
  items,
  children,
}: {
  label: string;
  tagline: string;
  tone: string;
  items: readonly (readonly [to: string, label: string, icon?: LucideIcon])[];
  children: ReactNode;
}) {
  const { pathname } = useLocation();
  const switchTo = useSwitchTarget(pathname);
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground md:flex-row">
      {/* Nền phủ hết chiều cao trang; phần menu bên trong dính ở đầu khi cuộn. */}
      <div className={cn("md:w-[16.25rem] md:shrink-0", tone)}>
        <nav
          aria-label={label}
          className="flex flex-col gap-6 px-4 py-5 text-[#f4f4f5] md:sticky md:top-0 md:min-h-screen md:gap-8 md:px-5 md:py-7"
        >
          <Link
            to="/"
            className="w-fit rounded-md text-[1.75rem] leading-none font-extrabold tracking-[-0.05em] text-[#f4f4f5] no-underline outline-none transition-opacity hover:opacity-80 focus-visible:ring-[3px] focus-visible:ring-[#a7e8c5] md:text-[2rem]"
          >
            ventix<span className="text-[#a7e8c5]">.</span>
            <span className="ml-2 font-serif text-base font-medium tracking-normal italic md:mt-1 md:ml-0 md:block md:text-[1.0625rem]">
              {tagline}
            </span>
          </Link>
          {/* Mobile: một hàng cuộn ngang; desktop: cột dọc, không cuộn. */}
          <ul className="m-0 flex list-none gap-1 overflow-x-auto p-0 text-base md:flex-col md:overflow-visible">
            {items.map(([to, name, Icon]) => (
              <li key={to} className="shrink-0">
                <NavLink to={to} className={navClass}>
                  {Icon ? <Icon aria-hidden="true" className="size-[1.125rem] shrink-0" /> : null}
                  {name}
                </NavLink>
              </li>
            ))}
          </ul>
          {/* Trang trí cuối thanh bên (chỉ desktop): cuống vé với lỗ khuyết. */}
          <div
            aria-hidden="true"
            className="relative mt-auto hidden overflow-hidden rounded-[1.125rem] bg-white/8 p-5 md:block"
          >
            <span className="absolute top-1/2 -left-3 size-6 -translate-y-1/2 rounded-full bg-black/25" />
            <span className="absolute top-1/2 -right-3 size-6 -translate-y-1/2 rounded-full bg-black/25" />
            <span className="block font-serif text-lg leading-snug italic opacity-90">
              Mỗi đêm diễn bắt đầu từ đây.
            </span>
            <span className="mt-3 block border-t-2 border-dashed border-white/25 pt-3 text-[0.8125rem] font-semibold tracking-[0.12em] uppercase opacity-60">
              ventix · {tagline}
            </span>
          </div>
        </nav>
      </div>
      <main
        id="main"
        className="relative min-w-0 flex-1 overflow-clip px-4 pt-4 pb-16 md:px-10 md:pt-6 md:pb-20 xl:px-14"
      >
        {/* Mảng trang trí nền: vệt sáng xanh và vòng tròn mảnh, không bắt chuột. */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-0">
          <div className="absolute -top-40 -right-40 size-[32.5rem] rounded-full bg-[radial-gradient(circle,rgb(45_194_117/0.18),transparent_65%)]" />
          <div className="absolute top-[45%] -left-48 size-[26.25rem] rounded-full bg-[radial-gradient(circle,rgb(167_232_197/0.16),transparent_65%)]" />
          <div className="absolute top-24 right-16 hidden size-40 rounded-full border-2 border-dashed border-foreground/8 2xl:block" />
          <div className="absolute right-40 bottom-24 hidden size-24 rotate-12 rounded-[1.375rem] border-2 border-foreground/6 2xl:block" />
        </div>
        <div className="relative mx-auto w-full max-w-[77.5rem]">
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-foreground/10 pb-4 md:mb-8">
            <Link
              to="/"
              className="group inline-flex h-10 items-center gap-2 rounded-full border-2 border-foreground/15 px-4 text-[0.9375rem] font-bold no-underline outline-none transition-colors hover:border-emphasis hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/60"
            >
              <ArrowLeft
                aria-hidden="true"
                className="size-4 transition-transform group-hover:-translate-x-0.5"
              />
              Về trang chủ
            </Link>
            {switchTo ? (
              <Link
                to={switchTo.to}
                className="inline-flex h-10 items-center gap-2 rounded-full px-4 text-[0.9375rem] font-bold text-link no-underline outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/60"
              >
                {switchTo.label}
                <ArrowRight aria-hidden="true" className="size-4" />
              </Link>
            ) : null}
          </div>
          <div key={pathname} className="animate-[fade-up_320ms_ease-out]">
            {children}
          </div>
        </div>
      </main>
    </div>
  );
}
