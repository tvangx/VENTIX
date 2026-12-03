import type { ReactNode } from "react";
import { Link, NavLink } from "react-router-dom";
import { cn } from "@/lib/utils";

const navClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    "block rounded-full px-4 py-3 font-semibold no-underline outline-none focus-visible:ring-[3px] focus-visible:ring-[#a7e8c5]",
    isActive ? "bg-[#a7e8c5] text-[#1c1c20]" : "text-[#f4f4f5] hover:bg-black/25",
  );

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
  items: readonly (readonly [to: string, label: string])[];
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground md:flex-row">
      {/* Nền phủ hết chiều cao trang; phần menu bên trong dính ở đầu khi cuộn. */}
      <div className={cn("md:w-[260px] md:shrink-0", tone)}>
        <nav
          aria-label={label}
          className="flex flex-col gap-6 px-4 py-5 text-[#f4f4f5] md:sticky md:top-0 md:gap-8 md:px-5 md:py-7"
        >
          <Link
            to="/"
            className="w-fit rounded-md text-[28px] leading-none font-extrabold tracking-[-0.05em] text-[#f4f4f5] no-underline outline-none focus-visible:ring-[3px] focus-visible:ring-[#a7e8c5] md:text-[32px]"
          >
            ventix<span className="text-[#a7e8c5]">.</span>
            <span className="ml-2 font-serif text-base font-medium tracking-normal text-[#a7e8c5] italic md:mt-1 md:ml-0 md:block md:text-[17px]">
              {tagline}
            </span>
          </Link>
          <ul className="m-0 flex list-none gap-1 overflow-x-auto p-0 text-base md:flex-col">
            {[...items, ["/", "Về trang khán giả"] as const].map(([to, name]) => (
              <li key={to} className="shrink-0">
                <NavLink to={to} end={to === "/"} className={navClass}>
                  {name}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      </div>
      <main id="main" className="min-w-0 flex-1 px-4 pt-6 pb-16 md:px-12 md:pt-9 md:pb-20">
        {children}
      </main>
    </div>
  );
}
