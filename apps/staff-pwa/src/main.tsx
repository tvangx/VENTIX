import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DARK_QUERY, useThemeStore } from "@/lib/theme/theme";
import { App } from "./app";
import { ErrorBoundary } from "./error-boundary";
import { listenBackButton } from "./lib/native";
import "./styles.css";

// Phần lớn thao tác chạy trên máy nên không được tạm dừng khi mất mạng.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: { networkMode: "always", retry: false, refetchOnWindowFocus: false },
    mutations: { networkMode: "always" },
  },
});

// Service worker do Workbox sinh lúc build (vite.config.ts). App Android đã có sẵn các file trong máy
// nên không cần.
if (import.meta.env.PROD && import.meta.env.BASE_URL === "/staff/")
  void navigator.serviceWorker?.register("/staff/sw.js", { scope: "/staff/" });

// Đang chọn "theo hệ thống" thì đổi theo khi hệ điều hành chuyển sáng/tối.
const { syncSystem } = useThemeStore.getState();
syncSystem();
if (typeof window.matchMedia === "function") {
  window.matchMedia(DARK_QUERY).addEventListener("change", syncSystem);
}

listenBackButton();

// Vite thay hằng lúc build nên bản thật không chứa mã mock.
if (import.meta.env.VITE_API_MOCKING === "true") {
  const { installMockBackend } = await import("./mocks/backend");
  installMockBackend();
}

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </QueryClientProvider>
  </StrictMode>,
);
