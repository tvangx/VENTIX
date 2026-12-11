import { Outlet, useLocation } from "react-router-dom";
import { ChatWidget } from "@/components/ai/chat-widget";
import { BackToTop } from "./back-to-top";
import { ScrollToTop } from "./scroll-to-top";
import { SiteFooter } from "./site-footer";
import { SiteHeader } from "./site-header";

export function RootLayout() {
  const { pathname } = useLocation();
  return (
    <div id="top" className="flex min-h-screen flex-col">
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
      <BackToTop />
      <ChatWidget />
    </div>
  );
}
