import { Link } from "react-router-dom";
import { Clock, Mail, MapPin, Phone } from "lucide-react";
import { Wordmark } from "@/components/brand/logo";
import { StageBeams } from "@/components/brand/stage-beams";
import { CONTACT } from "@/lib/site/contact";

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
      ["/verify", "Tra cứu vé"],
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
    title: "Về VENTIX",
    links: [
      ["/about", "Giới thiệu"],
      ["/about#faq", "Câu hỏi thường gặp"],
      ["/about#lien-he", "Liên hệ ban quản trị"],
    ],
  },
] as const;

const LINK_CLASS =
  "group inline-flex items-center gap-1.5 rounded-sm text-base font-semibold no-underline outline-none transition-colors hover:text-stage-emphasis focus-visible:ring-[3px] focus-visible:ring-stage-emphasis/70";

function ContactColumn() {
  const items = [
    { icon: Mail, label: CONTACT.email, href: `mailto:${CONTACT.email}` },
    { icon: Phone, label: CONTACT.phone, href: CONTACT.phoneHref },
    { icon: MapPin, label: CONTACT.address },
    { icon: Clock, label: CONTACT.hours },
  ];
  return (
    <section aria-label="Liên hệ" className="flex flex-col gap-3">
      <b className="text-sm tracking-[0.08em] uppercase opacity-70">Liên hệ</b>
      <address className="m-0 flex flex-col gap-2 not-italic">
        {items.map(({ icon: Icon, label, href }) => (
          // Icon nằm trong khung cao đúng một dòng chữ (leading-6) nên luôn thẳng hàng với dòng đầu.
          <span key={label} className="flex items-start gap-2 text-base leading-6">
            <span className="flex h-6 shrink-0 items-center">
              <Icon aria-hidden="true" className="size-4 opacity-70" />
            </span>
            {href ? (
              <a href={href} className={LINK_CLASS}>
                {label}
              </a>
            ) : (
              <span className="font-semibold opacity-85">{label}</span>
            )}
          </span>
        ))}
      </address>
    </section>
  );
}

export function SiteFooter() {
  const year = new Date().getUTCFullYear();
  return (
    <footer className="relative overflow-hidden border-t-2 border-stage-rule bg-stage text-stage-foreground dark:border-t">
      <StageBeams />
      <div className="relative mx-auto max-w-[82rem] px-4 pt-14 md:px-8 md:pt-20 xl:px-16">
        <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.4fr)_repeat(4,minmax(0,1fr))] lg:gap-8">
          <div className="flex flex-col gap-3">
            <p className="m-0 font-serif text-3xl leading-[1.1] text-stage-emphasis italic md:text-[2.5rem]">
              Hẹn gặp ở hàng ghế đầu.
            </p>
            <p className="m-0 max-w-[36ch] text-[0.9375rem] opacity-80">
              Vé sự kiện, merchandise và sàn bán lại có kiểm soát giá, trong một tài khoản.
            </p>
          </div>
          {COLUMNS.map((column) => (
            <nav key={column.title} aria-label={column.title} className="flex flex-col gap-3">
              <b className="text-sm tracking-[0.08em] uppercase opacity-70">{column.title}</b>
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {column.links.map(([to, label]) => (
                  <li key={to}>
                    <Link to={to} className={LINK_CLASS}>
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
          <ContactColumn />
        </div>
        {/* Chữ "ventix." cỡ vừa theo bề ngang khung (≈ 40%, tối đa 12rem), thẳng mép trái với nội dung. */}
        <div aria-hidden="true" className="mt-12 [container-type:inline-size] md:mt-16">
          <div className="pb-[0.04em] text-[clamp(4rem,16cqw,12rem)] leading-[0.8] whitespace-nowrap">
            <Wordmark className="tracking-[-0.065em]" />
          </div>
        </div>
        <p className="relative m-0 border-t border-stage-foreground/15 py-5 text-sm opacity-70">
          © {year} VENTIX
        </p>
      </div>
    </footer>
  );
}
