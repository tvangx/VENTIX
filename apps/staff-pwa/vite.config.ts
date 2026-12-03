/// <reference types="vitest/config" />
import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// App chạy tại /staff/ cùng địa chỉ với apps/web, vì identity chỉ nhận đăng nhập từ WEB_ORIGIN.
// Dev: mở http://localhost:5173/staff/ (apps/web chuyển tiếp sang cổng 5174).
export default defineConfig({
  base: "/staff/",
  plugins: [react(), tailwindcss()],
  resolve: {
    // Dùng chung nút, ô nhập, màu và kiểu API với apps/web.
    alias: { "@": fileURLToPath(new URL("../web/src", import.meta.url)) },
  },
  server: { port: 5174, strictPort: true },
  preview: { port: 5174, strictPort: true },
  // Test tạo khóa mã hóa thật, trên CI có lúc quá 5 giây mặc định.
  test: { environment: "node", include: ["src/**/*.spec.ts"], testTimeout: 30_000 },
});
