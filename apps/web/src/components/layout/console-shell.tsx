import { createContext, useContext, useId, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, ChevronDown, type LucideIcon } from "lucide-react";
import { createPortal } from "react-dom";
import { Link, NavLink, useLocation } from "react-router-dom";
import { useMe } from "@/lib/auth/auth-api";
import { cn } from "@/lib/utils";
import { ScrollToTop } from "./scroll-to-top";

/** Một mục menu: [đường dẫn, tên, icon]. */
export type ConsoleLink = readonly [to: string, label: string, icon?: LucideIcon];
/** Nhóm mục menu thả xuống (chỉ một nhóm mở tại một lúc). */
export interface ConsoleGroup {
  label: string;
  icon?: LucideIcon;
  items: readonly ConsoleLink[];
}
export type ConsoleItem = ConsoleLink | ConsoleGroup;

const isGroup = (item: ConsoleItem): item is ConsoleGroup => !Array.isArray(item);

const navClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    "flex items-center gap-2.5 rounded-full px-4 py-2.5 font-semibold whitespace-nowrap no-underline md:rounded-[1.25rem] md:leading-snug md:whitespace-normal outline-none transition-[background-color,color,transform] duration-200 focus-visible:ring-[3px] focus-visible:ring-[#a7e8c5]",
    isActive
      ? "bg-[#a7e8c5] text-[#1c1c20] shadow-[0_8px_20px_-12px_rgb(0_0_0/0.6)]"
      : "text-[#f4f4f5] hover:bg-white/10",
  );

/** Mục menu khớp trang hiện tại: đường dẫn dài nhất là tiền tố của pathname. */
function currentLink(items: readonly ConsoleItem[], pathname: string): ConsoleLink | null {
  const links = items.flatMap((item) => (isGroup(item) ? item.items : [item]));
  let best: ConsoleLink | null = null;
  for (const link of links) {
    const to = link[0];
    if ((pathname === to || pathname.startsWith(`${to}/`)) && to.length > (best?.[0].length ?? 0))
      best = link;
  }
  return best;
}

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

/** Chỗ ở góc phải header của khung, nơi trang con đặt tiêu đề của mình (xem `ConsoleTitle`). */
const TitleSlot = createContext<HTMLElement | null>(null);

/**
 * Tiêu đề trang đặt ở góc phải header của khu làm việc. Ngoài khung (test riêng một trang) thì hiện
 * ngay tại chỗ.
 */
export function ConsoleTitle({ children }: { children: ReactNode }) {
  const slot = useContext(TitleSlot);
  const heading = (
    <h1 className="m-0 text-right text-2xl leading-tight font-extrabold tracking-[-0.03em] md:text-[1.75rem]">
      {children}
    </h1>
  );
  return slot ? createPortal(heading, slot) : heading;
}

function NavItem({ link: [to, name, Icon] }: { link: ConsoleLink }) {
  return (
    <NavLink to={to} className={navClass}>
      {Icon ? <Icon aria-hidden="true" className="size-[1.125rem] shrink-0" /> : null}
      {name}
    </NavLink>
  );
}

function NavGroup({
  group,
  open,
  onToggle,
}: {
  group: ConsoleGroup;
  open: boolean;
  onToggle: () => void;
}) {
  const id = useId();
  const Icon = group.icon;
  return (
    <li className="shrink-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={onToggle}
        className="flex w-full cursor-pointer items-center gap-2.5 rounded-full px-4 py-2.5 font-semibold whitespace-nowrap text-[#f4f4f5] md:rounded-[1.25rem] md:leading-snug md:whitespace-normal outline-none transition-colors hover:bg-white/10 focus-visible:ring-[3px] focus-visible:ring-[#a7e8c5]"
      >
        {Icon ? <Icon aria-hidden="true" className="size-[1.125rem] shrink-0" /> : null}
        <span className="flex-1 text-left">{group.label}</span>
        <ChevronDown
          aria-hidden="true"
          className={cn("size-4 shrink-0 transition-transform duration-200", open && "rotate-180")}
        />
      </button>
      <ul
        id={id}
        hidden={!open}
        className="m-0 mt-1 flex list-none flex-col gap-1 p-0 md:ml-3 md:border-l md:border-white/15 md:pl-1.5"
      >
        {group.items.map((link) => (
          <li key={link[0]}>
            <NavItem link={link} />
          </li>
        ))}
      </ul>
    </li>
  );
}

/** Khung khu làm việc (V-105 `Wizard`, `Admin`): thanh bên đậm màu, nội dung nền sáng. */
export function ConsoleShell({
  label,
  tagline,
  tone,
  home,
  items,
  children,
}: {
  label: string;
  tagline: string;
  tone: string;
  /** Trang tổng quan của khu: bấm logo "ventix. <tagline>" thì về đây. */
  home: string;
  items: readonly ConsoleItem[];
  children: ReactNode;
}) {
  const { pathname } = useLocation();
  const switchTo = useSwitchTarget(pathname);
  const current = currentLink(items, pathname);
  const currentGroup = current
    ? (items.find((item): item is ConsoleGroup => isGroup(item) && item.items.includes(current))
        ?.label ?? null)
    : null;
  // Nhóm đang mở: mặc định là nhóm chứa trang hiện tại; mở nhóm này thì nhóm kia đóng.
  const [openGroup, setOpenGroup] = useState<{ on: string; label: string | null } | null>(null);
  const expanded = openGroup?.on === pathname ? openGroup.label : currentGroup;
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const pageName = current?.[1] ?? null;

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground md:flex-row">
      <ScrollToTop />
      {/* Nền phủ hết chiều cao trang; phần menu bên trong dính ở đầu khi cuộn. */}
      <div className={cn("md:w-[16.5rem] md:shrink-0", tone)}>
        <nav
          aria-label={label}
          className="flex flex-col gap-5 px-4 py-4 text-[#f4f4f5] md:sticky md:top-0 md:min-h-screen md:gap-6 md:px-4 md:py-6"
        >
          <Link
            to={home}
            className="w-fit rounded-md text-[1.625rem] leading-none font-extrabold tracking-[-0.05em] text-[#f4f4f5] no-underline outline-none transition-opacity hover:opacity-80 focus-visible:ring-[3px] focus-visible:ring-[#a7e8c5] md:text-[1.75rem]"
          >
            ventix<span className="text-[#a7e8c5]">.</span>
            <span className="ml-2 font-serif text-base font-medium tracking-normal italic md:mt-1 md:ml-0 md:block">
              {tagline}
            </span>
          </Link>
          {/* Mobile: một hàng cuộn ngang; desktop: cột dọc, không cuộn. */}
          <ul className="m-0 flex list-none gap-1 overflow-x-auto p-0 text-[0.9375rem] md:flex-col md:overflow-visible">
            {items.map((item) =>
              isGroup(item) ? (
                <NavGroup
                  key={item.label}
                  group={item}
                  open={expanded === item.label}
                  onToggle={() =>
                    setOpenGroup({
                      on: pathname,
                      label: expanded === item.label ? null : item.label,
                    })
                  }
                />
              ) : (
                <li key={item[0]} className="shrink-0">
                  <NavItem link={item} />
                </li>
              ),
            )}
          </ul>
        </nav>
      </div>
      <div className="relative flex min-w-0 flex-1 flex-col">
        <main
          id="main"
          className="relative min-w-0 flex-1 overflow-clip px-4 pt-3 pb-12 md:px-8 md:pt-4 md:pb-14 xl:px-12"
        >
          {/* Mảng trang trí nền: vệt sáng xanh, không bắt chuột. */}
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-0">
            <div className="absolute -top-40 -right-40 size-[32.5rem] rounded-full bg-[radial-gradient(circle,rgb(45_194_117/0.18),transparent_65%)]" />
            <div className="absolute top-[45%] -left-48 size-[26.25rem] rounded-full bg-[radial-gradient(circle,rgb(167_232_197/0.16),transparent_65%)]" />
          </div>
          <div className="relative mx-auto w-full max-w-console">
            {/* Header của khung: về trang chủ (trái) · khu đang ở và tên trang (phải). */}
            <header className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-foreground/10 pb-3 md:mb-6">
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  to="/"
                  className="group inline-flex h-9 items-center gap-2 rounded-full border-2 border-foreground/15 px-3.5 text-sm font-bold no-underline outline-none transition-colors hover:border-emphasis hover:bg-accent hover:text-accent-foreground focus-visible:ring-[3px] focus-visible:ring-ring/60"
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
                    className="inline-flex h-9 items-center gap-2 rounded-full px-3.5 text-sm font-bold text-link no-underline outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/60"
                  >
                    {switchTo.label}
                    <ArrowRight aria-hidden="true" className="size-4" />
                  </Link>
                ) : null}
              </div>
              <div className="ml-auto flex min-w-0 flex-col items-end gap-0.5">
                <span className="text-xs font-semibold tracking-[0.08em] text-muted-foreground uppercase">
                  {label}
                  {pageName ? ` · ${pageName}` : ""}
                </span>
                <div ref={setSlot} className="contents" />
              </div>
            </header>
            <TitleSlot.Provider value={slot}>
              <div key={pathname} className="animate-[fade-up_320ms_ease-out]">
                {children}
              </div>
            </TitleSlot.Provider>
          </div>
        </main>
        {/* Footer của khung: đang ở khu nào, trang nào. */}
        <footer className="relative border-t border-foreground/10 px-4 py-3 text-sm text-muted-foreground md:px-8 xl:px-12">
          <div className="mx-auto flex w-full max-w-console flex-wrap items-center justify-between gap-2">
            <span>
              <b className="font-extrabold text-foreground">ventix.</b> {tagline}
              {pageName ? ` · ${pageName}` : ""}
            </span>
            <span>© {new Date().getUTCFullYear()} VENTIX</span>
          </div>
        </footer>
      </div>
    </div>
  );
}
