import { useEffect } from "react";
import { Link, useLocation } from "react-router-dom";
import { ChevronDown, Clock, Mail, MapPin, Phone, QrCode, Repeat, ShieldCheck } from "lucide-react";
import { StageBeams } from "@/components/brand/stage-beams";
import { Button } from "@/components/ui/button";
import { seedFaq } from "@/mocks/seed";
import { CONTACT } from "@/lib/site/contact";

// Trang "Về VENTIX": giới thiệu nền tảng, câu hỏi thường gặp (nội dung tĩnh trong seed V-104) và
// thông tin liên hệ ban quản trị. Footer trỏ vào các neo #faq và #lien-he.

const FAQ_GROUPS: { id: string; title: string }[] = [
  { id: "mua-ve", title: "Mua vé" },
  { id: "thanh-toan", title: "Thanh toán và hoàn tiền" },
  { id: "ve-va-check-in", title: "Vé và check-in" },
  { id: "resale", title: "Bán lại vé" },
  { id: "merch", title: "Merch" },
  { id: "tai-khoan", title: "Tài khoản" },
];

const HIGHLIGHTS = [
  {
    icon: ShieldCheck,
    title: "Không bán trùng ghế",
    body: "Mỗi ghế chỉ giữ cho một người tại một thời điểm; ngày mở bán đông người có phòng chờ xếp lượt.",
  },
  {
    icon: QrCode,
    title: "Vé QR tự đổi",
    body: "Mã QR trên vé đổi sau mỗi 30 giây nên ảnh chụp màn hình không dùng được để vào cửa.",
  },
  {
    icon: Repeat,
    title: "Bán lại có kiểm soát",
    body: "Sàn bán lại chính thức, giá tối đa 120% giá gốc, tiền được giữ trung gian tới khi chuyển vé xong.",
  },
] as const;

export function AboutPage() {
  const { hash } = useLocation();
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView?.({ block: "start" });
  }, [hash]);

  return (
    <>
      <section className="relative overflow-hidden bg-stage text-stage-foreground">
        <StageBeams />
        <div className="relative mx-auto flex max-w-[82rem] flex-col gap-5 px-4 pt-10 pb-12 md:px-8 md:pt-14 md:pb-16 xl:px-16">
          <h1 className="m-0 text-[2.5rem] leading-[0.9] font-extrabold tracking-[-0.05em] md:text-[3.75rem]">
            Về <span className="font-serif font-medium text-stage-emphasis italic">VENTIX</span>
          </h1>
          <p className="m-0 max-w-[60ch] text-lg">
            VENTIX là nền tảng bán vé sự kiện, merchandise và sàn bán lại vé trong cùng một tài
            khoản. Người mua chọn ghế, thanh toán và nhận vé điện tử; ban tổ chức tạo sự kiện, theo
            dõi doanh thu và soát vé ngay cả khi mất mạng.
          </p>
        </div>
      </section>

      <div className="mx-auto flex max-w-[82rem] flex-col gap-16 px-4 py-12 md:px-8 md:py-16 xl:px-16">
        <ul aria-label="Điểm nổi bật" className="m-0 grid list-none gap-5 p-0 md:grid-cols-3">
          {HIGHLIGHTS.map(({ icon: Icon, title, body }) => (
            <li
              key={title}
              className="flex flex-col gap-3 rounded-[1.375rem] border border-foreground/10 bg-card p-6 text-card-foreground"
            >
              <Icon aria-hidden="true" className="size-7 text-emphasis" />
              <b className="text-xl leading-tight font-extrabold">{title}</b>
              <p className="m-0 text-[0.9375rem] text-muted-foreground">{body}</p>
            </li>
          ))}
        </ul>

        <section id="faq" aria-labelledby="faq-title" className="flex scroll-mt-24 flex-col gap-6">
          <h2
            id="faq-title"
            className="m-0 text-[2.5rem] leading-[0.95] font-extrabold tracking-[-0.04em] md:text-[2.5rem]"
          >
            Câu hỏi <span className="font-serif font-medium text-emphasis italic">thường gặp</span>
          </h2>
          <div className="grid gap-8 lg:grid-cols-2">
            {FAQ_GROUPS.map((group) => {
              const items = seedFaq
                .filter((item) => item.category === group.id)
                .sort((a, b) => a.order - b.order);
              if (items.length === 0) return null;
              return (
                <section key={group.id} aria-label={group.title} className="flex flex-col gap-3">
                  <h3 className="m-0 text-sm font-bold tracking-[0.08em] text-muted-foreground uppercase">
                    {group.title}
                  </h3>
                  {items.map((item) => (
                    <details
                      key={item.id}
                      className="group rounded-[1.125rem] border border-foreground/10 bg-card text-card-foreground open:border-emphasis/40"
                    >
                      <summary className="flex cursor-pointer list-none items-start justify-between gap-4 rounded-[1.125rem] px-5 py-4 text-[1.0625rem] font-bold outline-none focus-visible:ring-4 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                        {item.question}
                        <ChevronDown
                          aria-hidden="true"
                          className="mt-1 size-5 shrink-0 transition-transform group-open:rotate-180"
                        />
                      </summary>
                      <p className="m-0 px-5 pb-5 text-[0.9375rem] leading-relaxed text-muted-foreground">
                        {item.answer}
                      </p>
                    </details>
                  ))}
                </section>
              );
            })}
          </div>
        </section>

        <section
          id="lien-he"
          aria-labelledby="contact-title"
          className="flex scroll-mt-24 flex-col gap-6 rounded-[1.75rem] bg-stage p-6 text-stage-foreground md:p-10"
        >
          <h2
            id="contact-title"
            className="m-0 text-[2.5rem] leading-[0.95] font-extrabold tracking-[-0.04em] md:text-[2.5rem]"
          >
            Liên hệ{" "}
            <span className="font-serif font-medium text-stage-emphasis italic">ban quản trị</span>
          </h2>
          <p className="m-0 max-w-[60ch] text-lg opacity-85">
            Cần hỗ trợ về đơn hàng, vé, hoàn tiền hoặc muốn hợp tác mở bán sự kiện trên VENTIX? Liên
            hệ với chúng tôi qua các kênh dưới đây.
          </p>
          <address className="m-0 grid gap-4 not-italic sm:grid-cols-2">
            <ContactItem
              icon={Mail}
              label="Email"
              value={CONTACT.email}
              href={`mailto:${CONTACT.email}`}
            />
            <ContactItem
              icon={Phone}
              label="Hotline"
              value={CONTACT.phone}
              href={CONTACT.phoneHref}
            />
            <ContactItem icon={MapPin} label="Địa chỉ" value={CONTACT.address} />
            <ContactItem icon={Clock} label="Giờ hỗ trợ" value={CONTACT.hours} />
          </address>
          <div className="flex flex-wrap gap-3">
            <Button asChild variant="paper">
              <a href={`mailto:${CONTACT.email}`}>Gửi email cho chúng tôi</a>
            </Button>
            <Button asChild variant="outline">
              <Link to="/organizer">Đăng ký làm ban tổ chức</Link>
            </Button>
          </div>
        </section>
      </div>
    </>
  );
}

function ContactItem({
  icon: Icon,
  label,
  value,
  href,
}: {
  icon: typeof Mail;
  label: string;
  value: string;
  href?: string;
}) {
  return (
    <span className="flex items-start gap-3 rounded-[1.125rem] border border-stage-foreground/15 p-4">
      <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-stage-emphasis" />
      <span className="flex flex-col gap-0.5">
        <span className="text-sm opacity-70">{label}</span>
        {href ? (
          <a
            href={href}
            className="rounded-sm text-lg font-bold no-underline outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-stage-emphasis/70"
          >
            {value}
          </a>
        ) : (
          <b className="text-lg">{value}</b>
        )}
      </span>
    </span>
  );
}
