/// <reference types="vitest/config" />
import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Web không còn phục vụ app này; nhân viên dùng app Android. Bản trình duyệt chỉ để phát triển:
// `pnpm dev:mock` rồi mở http://localhost:5174/staff/.
// App Android (mode `android-mock`) mang sẵn các file này trong máy nên chạy ở gốc `/`, build riêng ra
// dist/android.
export default defineConfig(({ mode }) => ({
  base: mode.startsWith("android") ? "/" : "/staff/",
  build: { outDir: mode.startsWith("android") ? "dist/android" : "dist" },
  plugins: [react(), tailwindcss()],
  resolve: {
    // Dùng chung nút, ô nhập, màu và kiểu API với apps/web.
    alias: { "@": fileURLToPath(new URL("../web/src", import.meta.url)) },
  },
  server: { port: 5174, strictPort: true },
  preview: { port: 5174, strictPort: true },
  // Test tạo khóa mã hóa thật, trên CI có lúc quá 5 giây mặc định.
  test: { environment: "node", include: ["src/**/*.spec.ts"], testTimeout: 30_000 },
}));
