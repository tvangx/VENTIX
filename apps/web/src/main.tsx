import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router-dom";
import { AppProviders } from "@/app/providers";
import { router } from "@/app/router";
import { clearDrafts } from "@/lib/draft";
import "./styles.css";

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Missing #root element");
}

// Mock chỉ có ở dev và khi bật VITE_API_MOCKING; Vite thay hằng lúc build nên bản production
// không chứa mã MSW. Worker phải sẵn sàng trước khi render để request đầu tiên đã bị chặn.
async function enableMocking(): Promise<void> {
  if (import.meta.env.DEV && import.meta.env.VITE_API_MOCKING === "true") {
    const { startMockWorker } = await import("@/mocks/browser");
    await startMockWorker();
    return;
  }
  // Đã từng chạy `dev:mock` trên cùng origin thì worker MSW vẫn còn đăng ký trong trình duyệt và
  // tiếp tục trả dữ liệu giả; gỡ nó rồi tải lại để request đi tới backend thật.
  if (import.meta.env.DEV && "serviceWorker" in navigator) {
    const registrations = await navigator.serviceWorker.getRegistrations();
    const stale = registrations.filter((r) =>
      [r.active, r.waiting, r.installing].some((w) =>
        w?.scriptURL.endsWith("/mockServiceWorker.js"),
      ),
    );
    if (stale.length > 0) {
      await Promise.all(stale.map((r) => r.unregister()));
      window.location.reload();
      await new Promise<never>(() => undefined);
    }
  }
}

clearDrafts({ expiredOnly: true });

void enableMocking().then(() => {
  createRoot(rootElement).render(
    <StrictMode>
      <AppProviders>
        <RouterProvider router={router} />
      </AppProviders>
    </StrictMode>,
  );
});
