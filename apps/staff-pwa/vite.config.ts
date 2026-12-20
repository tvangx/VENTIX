/// <reference types="vitest/config" />
import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";

// Web không còn phục vụ app này; nhân viên dùng app Android hoặc iOS. Bản trình duyệt chỉ để phát triển:
// `pnpm dev:mock` rồi mở http://localhost:5174/staff/ (dữ liệu mẫu), hoặc `pnpm dev:real` rồi mở
// http://localhost:5175/staff/ (backend thật qua Kong).
// App Android và iOS (mode `android-mock`, `ios-mock`) mang sẵn các file này trong máy nên chạy ở gốc `/`,
// build riêng ra dist/native (webDir của Capacitor).
// Bản web dùng service worker do Workbox sinh lúc build (vite-plugin-pwa, chế độ generateSW) để mở được
// khi mất mạng. Chỉ lưu giao diện và font, không lưu phản hồi API: lượt quét offline nằm trong vault và
// được gửi bằng src/lib/sync.ts.

// Chỉ dùng cho dev server: /api đi qua proxy nên cùng origin, cookie refresh hoạt động. Identity chỉ nhận
// đăng nhập từ WEB_ORIGIN (cổng của apps/web) nên proxy gửi Origin đó thay cho cổng của app này.
const apiProxy = {
  "/api": {
    target: "http://localhost:8000",
    changeOrigin: true,
    headers: { origin: "http://localhost:5173" },
  },
};

export default defineConfig(({ mode }) => {
  const native = mode.startsWith("android") || mode.startsWith("ios");
  return {
    base: native ? "/" : "/staff/",
    build: { outDir: native ? "dist/native" : "dist" },
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        // App Android và iOS đã có sẵn các file trong máy nên không cần service worker.
        disable: native,
        // Tự đăng ký trong src/main.tsx để không tải lại trang giữa lúc soát vé.
        injectRegister: false,
        manifest: {
          name: "VENTIX Soát vé",
          short_name: "Soát vé",
          lang: "vi",
          start_url: "/staff/",
          scope: "/staff/",
          display: "standalone",
          background_color: "#1c1c20",
          theme_color: "#1c1c20",
          icons: [{ src: "/staff/favicon.svg", sizes: "any", type: "image/svg+xml" }],
        },
        workbox: {
          globPatterns: ["**/*.{js,css,html,svg}"],
          // Mất mạng thì mọi trang trong /staff/ mở bằng bản index.html đã lưu.
          navigateFallback: "/staff/index.html",
          navigateFallbackAllowlist: [/^\/staff\//],
          // Bản mới chờ đến khi đóng hết cửa sổ app rồi mới chạy, tránh đổi file giữa phiên soát vé.
          skipWaiting: false,
          clientsClaim: true,
          cleanupOutdatedCaches: true,
          runtimeCaching: [
            {
              urlPattern: ({ url }) => url.origin === "https://fonts.googleapis.com",
              handler: "StaleWhileRevalidate",
              options: { cacheName: "staff-google-fonts-css" },
            },
            {
              urlPattern: ({ url }) => url.origin === "https://fonts.gstatic.com",
              handler: "CacheFirst",
              options: {
                cacheName: "staff-google-fonts",
                cacheableResponse: { statuses: [0, 200] },
                expiration: { maxEntries: 30, maxAgeSeconds: 60 * 60 * 24 * 365 },
              },
            },
          ],
        },
      }),
    ],
    resolve: {
      // Dùng chung nút, ô nhập, màu và kiểu API với apps/web.
      alias: { "@": fileURLToPath(new URL("../web/src", import.meta.url)) },
    },
    server: { port: 5174, strictPort: true, proxy: apiProxy },
    preview: { port: 5174, strictPort: true },
    // Test tạo khóa mã hóa thật, trên CI có lúc quá 5 giây mặc định.
    test: { environment: "node", include: ["src/**/*.spec.ts"], testTimeout: 30_000 },
  };
});
