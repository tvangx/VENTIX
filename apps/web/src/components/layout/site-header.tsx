import { useQueryClient } from "@tanstack/react-query";
import { Briefcase, Menu, ShieldCheck, X, LogOut } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { LogoLink } from "@/components/brand/logo";
import { ThemeToggle } from "@/components/theme/theme-toggle";
import { Button } from "@/components/ui/button";
import { logout, useMe } from "@/lib/auth/auth-api";
import { useNeedsPhone } from "@/lib/auth/phone";
import { loginPathFor } from "@/lib/auth/redirect";
import { useAuthStore } from "@/lib/http/auth-store";
import { cn } from "@/lib/utils";
import { MAIN_NAV } from "./nav";
import { NotificationBell } from "./notification-bell";

function navClass({ isActive }: { isActive: boolean }) {
  return cn(
    "rounded-md underline-offset-8 outline-none hover:text-stage-emphasis focus-visible:ring-[3px] focus-visible:ring-stage-emphasis/70",
    isActive && "text-stage-emphasis underline decoration-2",
  );
}

/** Lối vào khu làm việc theo quyền: Hậu trường (ban tổ chức), Quản trị (admin). */
function useWorkspaces() {
  const me = useMe().data;
  const links: { to: string; label: string; icon: typeof Briefcase }[] = [];
  if (me?.memberships.some((m) => m.role === "ORGANIZER")) {
    links.push({ to: "/organizer", label: "Hậu trường", icon: Briefcase });
  }
  if (me?.roles.includes("ADMIN")) {
    links.push({ to: "/admin", label: "Quản trị", icon: ShieldCheck });
  }
  return links;
}

/** Chấm xanh nhấp nháy: tài khoản chưa xác thực số điện thoại (cần trước khi mua vé). */
function AttentionDot({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={cn("pointer-events-none flex size-3", className)}>
      <span className="absolute inline-flex size-3 animate-ping rounded-full bg-primary opacity-75 motion-reduce:hidden" />
      <span className="relative inline-flex size-3 rounded-full border-2 border-stage bg-primary" />
    </span>
  );
}

const NEEDS_PHONE_HINT = "Chưa xác thực số điện thoại";

function useLogout() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return async () => {
    try {
      await logout(queryClient);
    } finally {
      navigate("/", { replace: true });
    }
  };
}

export function SiteHeader() {
  const status = useAuthStore((state) => state.status);
  const location = useLocation();
  const onLogout = useLogout();
  // Menu mobile gắn với trang lúc mở: đổi trang thì tự đóng, không cần effect.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const menuOpen = openOn === location.pathname;
  const setMenuOpen = (open: boolean) => setOpenOn(open ? location.pathname : null);
  const menuId = useId();
  const loginTo = loginPathFor(`${location.pathname}${location.search}`);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenOn(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  const authed = status === "authenticated";
  const workspaces = useWorkspaces();
  const needsPhone = useNeedsPhone();

  return (
    <header className="relative border-b-2 border-stage-rule bg-stage text-stage-foreground dark:border-b">
      <div className="mx-auto flex max-w-page items-center justify-between gap-4 px-4 py-2 md:px-8 md:py-3 xl:px-16">
        <LogoLink />

        <nav
          aria-label="Chính"
          className="hidden items-center gap-5 text-[1.0625rem] font-semibold whitespace-nowrap lg:flex xl:gap-8"
        >
          {MAIN_NAV.map((item) => (
            <NavLink key={item.to} to={item.to} className={navClass}>
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="hidden items-center gap-2 whitespace-nowrap lg:flex xl:gap-3">
          <ThemeToggle />
          {authed ? (
            <>
              {workspaces.map(({ to, label, icon: Icon }) => (
                <Button
                  key={to}
                  asChild
                  variant="outline"
                  size="sm"
                  className="hover:bg-stage-foreground/15"
                >
                  {/* 1024–1279px không đủ chỗ: chỉ hiện icon, tên vẫn đọc được (sr-only) và hiện khi rê chuột. */}
                  <Link to={to} title={label} className="max-xl:px-3">
                    <Icon aria-hidden="true" />
                    <span className="max-xl:sr-only">{label}</span>
                  </Link>
                </Button>
              ))}
              <NotificationBell />
              <Button asChild variant="paper" size="sm" className="relative">
                <Link to="/account" title={needsPhone ? NEEDS_PHONE_HINT : undefined}>
                  Tài khoản
                  {needsPhone ? (
                    <>
                      <span className="sr-only">{` (${NEEDS_PHONE_HINT})`}</span>
                      <AttentionDot className="absolute -top-1 -right-1" />
                    </>
                  ) : null}
                </Link>
              </Button>
              <Button
                variant="outline"
                size="sm"
                title="Đăng xuất"
                className="hover:bg-stage-foreground/15 max-xl:px-3"
                onClick={onLogout}
              >
                <LogOut aria-hidden="true" className="xl:hidden" />
                <span className="max-xl:sr-only">Đăng xuất</span>
              </Button>
            </>
          ) : (
            <Button asChild variant="paper" size="sm">
              <Link to={loginTo}>Đăng nhập</Link>
            </Button>
          )}
        </div>

        <div className="flex items-center gap-1.5 lg:hidden">
          {authed ? (
            <NotificationBell />
          ) : (
            <Button asChild variant="paper" size="sm">
              <Link to={loginTo}>Đăng nhập</Link>
            </Button>
          )}
          <button
            type="button"
            aria-expanded={menuOpen}
            aria-controls={menuId}
            aria-label={menuOpen ? "Đóng menu" : "Mở menu"}
            onClick={() => setMenuOpen(!menuOpen)}
            className="relative inline-flex size-11 cursor-pointer items-center justify-center rounded-full border-2 border-stage-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-stage-emphasis/70"
          >
            {authed && needsPhone && !menuOpen ? (
              <AttentionDot className="absolute -top-0.5 -right-0.5" />
            ) : null}
            {menuOpen ? (
              <X aria-hidden className="size-5" />
            ) : (
              <Menu aria-hidden className="size-5" />
            )}
          </button>
        </div>
      </div>

      <div
        id={menuId}
        hidden={!menuOpen}
        className="border-t border-stage-foreground/20 px-4 pt-2 pb-5 lg:hidden"
      >
        <nav aria-label="Chính (mobile)" className="flex flex-col text-lg font-semibold">
          {MAIN_NAV.map((item) => (
            <NavLink key={item.to} to={item.to} className={cn(navClass, "py-3")}>
              {item.label}
            </NavLink>
          ))}
          {authed ? (
            <NavLink
              to="/account"
              className={(state) => cn(navClass(state), "inline-flex items-center gap-3 py-3")}
            >
              Tài khoản
              {needsPhone ? (
                <span className="rounded-full bg-primary px-2.5 py-0.5 text-sm font-bold text-primary-foreground">
                  {NEEDS_PHONE_HINT}
                </span>
              ) : null}
            </NavLink>
          ) : null}
          {workspaces.map(({ to, label }) => (
            <NavLink key={to} to={to} className={cn(navClass, "py-3")}>
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <ThemeToggle />
          {authed ? (
            <Button
              variant="outline"
              size="sm"
              className="hover:bg-stage-foreground/15"
              onClick={onLogout}
            >
              Đăng xuất
            </Button>
          ) : null}
        </div>
      </div>
    </header>
  );
}
