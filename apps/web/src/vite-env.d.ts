/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "true" để bật mock MSW khi chạy dev (xem src/mocks/README.md). */
  readonly VITE_API_MOCKING?: string;
  /** Cổng thanh toán; mặc định MOCK khi chạy dev, VNPAY ở bản build. */
  readonly VITE_PAYMENT_PROVIDER?: "VNPAY" | "MOCK";
  /** "true" để bắt xác thực số điện thoại trước khi mua vé; mặc định tắt vì identity chưa có API. */
  readonly VITE_PHONE_VERIFICATION?: string;
  /** Gốc URL công khai của ảnh tải lên (MinIO bucket event-banners); mặc định bản dev. */
  readonly VITE_PUBLIC_ASSET_BASE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
