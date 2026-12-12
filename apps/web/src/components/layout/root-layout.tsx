import { Outlet, useLocation } from "react-router-dom";
import { ChatWidget } from "@/components/ai/chat-widget";
import { BackToTop } from "./back-to-top";
import { ScrollToTop } from "./scroll-to-top";
import { SiteFooter } from "./site-footer";
import { SiteHeader } from "./site-header";

export function RootLayout() {
  const { pathname } = useLocation();
  return (
    // Trang có thanh dính đáy (`data-bottom-bar`) thì các nút nổi nâng lên để không che thanh đó.
    <div
      id="top"
      className="has-[[data-bottom-bar]]:[--float-lift:5rem] flex min-h-screen flex-col"
    >
      <ScrollToTop />
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-full focus:bg-primary focus:px-4 focus:py-2 focus:font-bold focus:text-primary-foreground"
      >
        Bỏ qua tới nội dung
      </a>
      <SiteHeader />
      <main id="main" className="flex-1">
        {/* Đổi trang thì nội dung trượt nhẹ lên. */}
        <div key={pathname} className="animate-[fade-up_320ms_ease-out]">
          <Outlet />
        </div>
      </main>
      <SiteFooter />
      {/* Cột nút nổi ở góc phải: nút trợ lý (hoặc khung chat đang mở) nằm trên nút lên đầu trang. */}
      <div className="pointer-events-none fixed right-4 bottom-[calc(1rem+var(--float-lift,0rem))] z-40 flex max-h-[calc(100dvh-2rem-var(--float-lift,0rem))] flex-col items-end justify-end gap-3 has-[[data-chat=panel]]:z-50 md:right-8 md:bottom-[calc(2rem+var(--float-lift,0rem))] md:max-h-[calc(100dvh-4rem-var(--float-lift,0rem))]">
        <ChatWidget />
        <BackToTop />
      </div>
    </div>
  );
}
