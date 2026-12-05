import { Link } from "react-router-dom";
import { Wordmark } from "@/components/brand/logo";
import { StageBeams } from "@/components/brand/stage-beams";

// Footer đổi theo theme (V-105 "Theme sáng/tối"): lời chào và các nhóm link xếp cột ngang hàng, logo
// cỡ lớn ở cuối. Bản quyền nằm ngay trong footer (không có dải màu riêng); về đầu trang dùng nút nổi
// `BackToTop` thay cho link ở cuối trang.

const COLUMNS = [
  {
    title: "Khám phá",
    links: [
      ["/explore", "Sự kiện"],
      ["/merch", "Cửa hàng merch"],
      ["/resale", "Sàn bán lại"],
    ],
  },
  {
    title: "Tài khoản",
    links: [
      ["/tickets", "Vé của tôi"],
      ["/notifications", "Thông báo"],
      ["/account", "Tài khoản"],
    ],
  },
  {
    title: "Ban tổ chức",
    links: [
      ["/organizer", "Hậu trường"],
      ["/organizer/events/new", "Tạo sự kiện"],
    ],
  },
] as const;

export function SiteFooter() {
  const year = new Date().getUTCFullYear();
  return (
    <footer className="relative overflow-hidden border-t-2 border-stage-rule bg-stage text-stage-foreground dark:border-t">
      <StageBeams />
      <div className="relative mx-auto max-w-[1312px] px-4 pt-14 md:px-8 md:pt-20 xl:px-16">
        <div className="grid gap-10 md:grid-cols-[minmax(0,1.3fr)_repeat(3,minmax(0,1fr))] md:gap-8">
          <div className="flex flex-col gap-3">
            <p className="m-0 font-serif text-3xl leading-[1.1] text-stage-emphasis italic md:text-[40px]">
              Hẹn gặp ở hàng ghế đầu.
            </p>
            <p className="m-0 max-w-[36ch] text-[15px] opacity-80">
              Vé sự kiện, merchandise và sàn bán lại có kiểm soát giá, trong một tài khoản.
            </p>
          </div>
          {COLUMNS.map((column) => (
            <nav key={column.title} aria-label={column.title} className="flex flex-col gap-3">
              <b className="text-sm tracking-[0.08em] uppercase opacity-70">{column.title}</b>
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {column.links.map(([to, label]) => (
                  <li key={to}>
                    <Link
                      to={to}
                      className="group inline-flex items-center gap-1.5 rounded-sm text-base font-semibold no-underline outline-none transition-colors hover:text-stage-emphasis focus-visible:ring-[3px] focus-visible:ring-stage-emphasis/70"
                    >
                      <span
                        aria-hidden="true"
                        className="h-0.5 w-0 bg-current transition-all duration-200 group-hover:w-3"
                      />
                      {label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>
        <div
          aria-hidden="true"
          className="mt-12 -mb-[0.12em] -ml-[0.04em] text-[clamp(96px,25vw,380px)] leading-[0.78] md:mt-16"
        >
          <Wordmark className="tracking-[-0.065em]" />
        </div>
        <p className="relative m-0 border-t border-stage-foreground/15 py-5 text-sm opacity-70">
          © {year} VENTIX
        </p>
      </div>
    </footer>
  );
}
