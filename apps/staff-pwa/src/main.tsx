import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DARK_QUERY, useThemeStore } from "@/lib/theme/theme";
import { App } from "./app";
import { ErrorBoundary } from "./error-boundary";
import "./styles.css";

// Phần lớn thao tác chạy trên máy nên không được tạm dừng khi mất mạng.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: { networkMode: "always", retry: false, refetchOnWindowFocus: false },
    mutations: { networkMode: "always" },
  },
});

if (import.meta.env.PROD) void navigator.serviceWorker?.register("/staff/sw.js");

// Đang chọn "theo hệ thống" thì đổi theo khi hệ điều hành chuyển sáng/tối.
const { syncSystem } = useThemeStore.getState();
syncSystem();
if (typeof window.matchMedia === "function") {
  window.matchMedia(DARK_QUERY).addEventListener("change", syncSystem);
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
