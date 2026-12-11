import { useLayoutEffect } from "react";
import { useLocation } from "react-router-dom";

/**
 * Sang trang khác (đổi pathname) thì về đầu trang; có neo (#faq) thì để trang tự cuộn tới neo.
 * Không có cái này, bấm "Giới thiệu" ở footer sẽ mở /about mà vẫn giữ vị trí cuộn cuối trang
 * (trúng phần câu hỏi thường gặp).
 */
export function ScrollToTop() {
  const { pathname } = useLocation();
  useLayoutEffect(() => {
    // Đọc neo lúc đổi trang (không theo dõi): chỉ đổi neo trong cùng trang thì không chạy lại.
    if (window.location.hash) return;
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  }, [pathname]);
  return null;
}
