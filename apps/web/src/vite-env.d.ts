/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "true" để bật mock MSW khi chạy dev (xem src/mocks/README.md). */
  readonly VITE_API_MOCKING?: string;
  /** Cổng thanh toán; mặc định MOCK khi chạy dev, VNPAY ở bản build. */
  readonly VITE_PAYMENT_PROVIDER?: "VNPAY" | "MOCK";
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
