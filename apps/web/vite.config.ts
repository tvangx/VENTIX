/// <reference types="vitest/config" />
import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Kong (localhost:8000) định tuyến /api/<service>/...; proxy giữ cùng origin để cookie refresh hoạt động.
const KONG_URL = "http://localhost:8000";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Mô hình 3D (ADR-0039).
  assetsInclude: ["**/*.glb"],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": { target: KONG_URL, changeOrigin: true },
    },
  },
  preview: { port: 5173, strictPort: true },
  test: {
    // CI chạy đồng thời nhiều package Jest/Vitest; một worker tránh tranh CPU làm UI timeout.
    // Giữ nguyên timeout và toàn bộ assertion/test case.
    maxWorkers: 1,
    environment: "node",
    include: ["src/**/*.spec.{ts,tsx}"],
  },
});
