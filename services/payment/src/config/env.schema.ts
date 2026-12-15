import { authEnvShape, refineAuthEnv } from "@ticketing/auth-guard";
import { z } from "zod";
import { DEFAULT_PORT } from "../service.constants";

/** URL cổng VNPay được phép. Production (pay.vnpay.vn) do VNPay cấp khi go-live; chưa kiểm chứng với tài liệu sandbox (ADR-0035). */
export const VNPAY_PAYMENT_URLS = [
  "https://sandbox.vnpayment.vn/paymentv2/vpcpay.html",
  "https://sandbox.vnpaytest.vn/paymentv2/vpcpay.html",
  "https://pay.vnpay.vn/vpcpay.html",
] as const;
export const VNPAY_MERCHANT_API_URLS = [
  "https://sandbox.vnpayment.vn/merchant_webapi/api/transaction",
  "https://pay.vnpay.vn/merchant_webapi/api/transaction",
] as const;
/** Mã merchant của cổng giả (đủ 8 ký tự chữ-số như TmnCode thật) — dùng để định tuyến return/IPN. */
export const MOCK_GATEWAY_TMN_CODE = "MOCKTMN1";

/** Docker Compose truyền chuỗi rỗng cho biến không đặt (`${VAR:-}`); coi như bỏ trống để áp dụng mặc định. */
const emptyAsUndefined = (value: unknown): unknown => (value === "" ? undefined : value);

export const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().positive().default(DEFAULT_PORT),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
      .default("info"),
    LOG_FILE_PATH: z.string().min(1).optional(),
    LOG_FILE_MAX_BYTES: z.coerce.number().int().min(1024).default(10_485_760),
    LOG_FILE_MAX_FILES: z.coerce.number().int().min(1).max(10).default(3),
    DATABASE_URL: z.string().url(),
    /** Đặt biến này mới bật OpenTelemetry. */
    OTEL_EXPORTER_OTLP_ENDPOINT: z.string().url().optional(),
    KAFKA_BROKERS: z
      .string()
      .default("localhost:9092")
      .transform((v) => v.split(",")),
    PAYMENT_WORKERS_ENABLED: z
      .enum(["true", "false"])
      .default("true")
      .transform((v) => v === "true"),
    VNPAY_ENABLED: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),
    /** Cổng MOCK chỉ dành cho dev/test; production không được bật (Issue #132). */
    MOCK_PAYMENT_ENABLED: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),
    VNPAY_TMN_CODE: z.string().default(""),
    /** Sandbox, hoặc URL production do VNPay cấp khi go-live (chỉ chấp nhận đúng giá trị trong VNPAY_PAYMENT_URLS). */
    VNPAY_PAYMENT_URL: z
      .enum(VNPAY_PAYMENT_URLS)
      .default("https://sandbox.vnpayment.vn/paymentv2/vpcpay.html"),
    VNPAY_HASH_SECRET: z.string().default(""),
    VNPAY_CONFIRM_ON_RETURN: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),
    VNPAY_REFUND_ENABLED: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),
    VNPAY_REFUND_URL: z
      .enum(VNPAY_MERCHANT_API_URLS)
      .default("https://sandbox.vnpayment.vn/merchant_webapi/api/transaction"),
    VNPAY_REFUND_IP: z.string().ip().default("127.0.0.1"),
    VNPAY_REFUND_TIMEOUT_MS: z.coerce.number().int().min(100).max(60000).default(10000),
    REFUND_CONCURRENCY: z.coerce.number().int().min(1).max(50).default(5),
    REFUND_RATE_PER_SEC: z.coerce.number().int().min(1).max(1000000).default(5),
    REFUND_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
    REFUND_LEASE_MS: z.coerce.number().int().min(1000).max(300000).default(30000),
    REFUND_BACKOFF_MS: z.coerce.number().int().min(1).max(3600000).default(1000),
    REFUND_BACKOFF_MAX_MS: z.coerce.number().int().min(1).max(86400000).default(60000),
    /** Job đối soát payment PENDING với cổng (ADR-0031). Mặc định tắt; bật ở dev/demo hoặc khi đã xác minh sandbox. */
    PAYMENT_RECONCILIATION_ENABLED: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),
    PAYMENT_RECONCILIATION_INTERVAL_SEC: z.coerce.number().int().min(5).max(86400).default(300),
    /** Chỉ đối soát payment PENDING đã tạo quá ngưỡng này (IPN thường tới trong vài giây). */
    PAYMENT_RECONCILIATION_PENDING_AFTER_SEC: z.coerce
      .number()
      .int()
      .min(0)
      .max(86400)
      .default(300),
    /** Không hỏi lại cùng một payment trước khoảng này. */
    PAYMENT_RECONCILIATION_RECHECK_SEC: z.coerce.number().int().min(0).max(86400).default(900),
    /** Bỏ qua payment PENDING cũ hơn ngưỡng này (cổng không còn tra cứu đáng tin). */
    PAYMENT_RECONCILIATION_MAX_AGE_HOURS: z.coerce.number().int().min(1).max(720).default(72),
    PAYMENT_RECONCILIATION_BATCH_SIZE: z.coerce.number().int().min(1).max(1000).default(100),
    PAYMENT_RECONCILIATION_RATE_PER_SEC: z.coerce.number().int().min(1).max(100).default(2),
    /**
     * Ân hạn sau `expires_at` (ADR-0036): quá mốc này mà cổng trả lời chưa thu tiền thì payment PENDING → EXPIRED.
     * IPN thành công đến muộn vẫn được ghi nhận.
     */
    PAYMENT_RECONCILIATION_EXPIRY_GRACE_SEC: z.coerce
      .number()
      .int()
      .min(60)
      .max(86400)
      .default(1800),
    /** Khoảng tối thiểu giữa hai lần kích hoạt thủ công (429 nếu nhanh hơn). */
    PAYMENT_RECONCILIATION_MANUAL_COOLDOWN_SEC: z.coerce
      .number()
      .int()
      .min(0)
      .max(3600)
      .default(30),
    /** API nội bộ của ticket-service: kiểm tra vé đã bán lại trước khi hoàn tiền đơn gốc (B-02). */
    TICKET_SERVICE_URL: z
      .string()
      .url()
      .refine((value) => {
        const url = new URL(value);
        return (
          ["http:", "https:"].includes(url.protocol) &&
          !url.username &&
          !url.password &&
          url.pathname === "/" &&
          !url.search &&
          !url.hash
        );
      })
      .default("http://localhost:3005"),
    INTERNAL_API_KEY: z.string().min(16).optional(),
    TICKET_LOOKUP_TIMEOUT_MS: z.coerce.number().int().min(100).max(30000).default(3000),
    MOCK_REFUND_FAILURE_RATE: z.coerce.number().min(0).max(1).default(0),
    MOCK_REFUND_OUTCOME: z
      .enum(["RANDOM", "SUCCESS", "FAILURE", "LOST_RESPONSE"])
      .default("SUCCESS"),
    VNPAY_RETURN_URL: z.union([z.literal(""), z.string().url().max(255)]).default(""),
    VNPAY_IPN_URL: z.union([z.literal(""), z.string().url().max(255)]).default(""),
    MOCK_DELAY_MS: z.coerce.number().int().min(0).max(3600000).default(1000),
    MOCK_MAX_DELAY_MS: z.coerce.number().int().min(0).max(3600000).default(3000),
    MOCK_SUCCESS_RATE: z.coerce.number().min(0).max(1).default(0.95),
    MOCK_OUTCOME: z.enum(["RANDOM", "SUCCESS", "FAILURE"]).default("RANDOM"),
    MOCK_DUPLICATE_IPN: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),
    /**
     * Chế độ cổng thanh toán (ADR-0035). `mock`: cổng giả mô phỏng VNPay (chỉ dev/demo, bị chặn khi NODE_ENV=production).
     * `vnpay`: VNPay thật (sandbox/production), bắt buộc đủ khóa. Bỏ trống: giữ hành vi cũ theo VNPAY_ENABLED / MOCK_PAYMENT_ENABLED.
     * Khi đặt mode, mode là nguồn quyết định: VNPAY_ENABLED / MOCK_PAYMENT_ENABLED còn sót trong .env bị bỏ qua (an toàn hơn là lỗi khởi động).
     */
    PAYMENT_GATEWAY_MODE: z.preprocess(emptyAsUndefined, z.enum(["mock", "vnpay"]).optional()),
    /** `interactive`: trang thanh toán giả để người demo chọn kết quả. `auto`: tự trả kết quả theo MOCK_OUTCOME (test/tải). Mặc định interactive khi mode=mock, ngược lại auto. */
    MOCK_GATEWAY_FLOW: z.preprocess(emptyAsUndefined, z.enum(["interactive", "auto"]).optional()),
    /** URL trình duyệt truy cập được tới cổng giả (qua Kong/Vite proxy), không có dấu / ở cuối. */
    MOCK_GATEWAY_PUBLIC_URL: z
      .string()
      .url()
      .max(200)
      .default("http://localhost:8000/api/payment/v1/mock-gateway"),
    /** Khóa ký của cổng giả — KHÔNG phải khóa VNPay; chỉ để mô phỏng chữ ký. */
    MOCK_GATEWAY_HASH_SECRET: z
      .string()
      .min(16)
      .default("mock-gateway-local-hash-secret-do-not-use-in-production"),
    MOCK_GATEWAY_IPN_DELAY_SEC: z.coerce.number().int().min(1).max(3600).default(45),
    MOCK_GATEWAY_IPN_RETRY_SEC: z.coerce.number().int().min(1).max(3600).default(30),
    MOCK_GATEWAY_IPN_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(10),
    /** Phí cổng (MDR) mô phỏng trong báo cáo đối soát của cổng giả, đơn vị 1/100 %. 110 = 1,1%. */
    MOCK_GATEWAY_FEE_BPS: z.coerce.number().int().min(0).max(1000).default(110),
    /** Bật endpoint điều khiển demo (/v1/demo/*, chỉ ADMIN). Cấm khi production hoặc mode=vnpay. */
    DEMO_TOOLS_ENABLED: z
      .preprocess(emptyAsUndefined, z.enum(["true", "false"]).default("false"))
      .transform((v) => v === "true"),
    ...authEnvShape,
  })
  .superRefine((env, ctx) => {
    refineAuthEnv(env, ctx);
    if (
      env.NODE_ENV === "production" &&
      env.PAYMENT_GATEWAY_MODE !== "vnpay" &&
      env.MOCK_PAYMENT_ENABLED
    )
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["MOCK_PAYMENT_ENABLED"],
        message: "must not be enabled when NODE_ENV=production",
      });
    if (env.VNPAY_REFUND_ENABLED && !env.VNPAY_ENABLED)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["VNPAY_REFUND_ENABLED"],
        message: "requires VNPAY_ENABLED",
      });
    // Payment cũ hơn MAX_AGE không được quét nữa nên ân hạn dài hơn thì không bao giờ đóng được.
    if (
      env.PAYMENT_RECONCILIATION_EXPIRY_GRACE_SEC >=
      env.PAYMENT_RECONCILIATION_MAX_AGE_HOURS * 3600
    )
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["PAYMENT_RECONCILIATION_EXPIRY_GRACE_SEC"],
        message: "must be shorter than PAYMENT_RECONCILIATION_MAX_AGE_HOURS",
      });
    if (env.REFUND_LEASE_MS <= env.VNPAY_REFUND_TIMEOUT_MS)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["REFUND_LEASE_MS"],
        message: "must exceed provider timeout",
      });
    if (env.REFUND_BACKOFF_MAX_MS < env.REFUND_BACKOFF_MS)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["REFUND_BACKOFF_MAX_MS"],
        message: "must be >= REFUND_BACKOFF_MS",
      });
    if (env.MOCK_MAX_DELAY_MS < env.MOCK_DELAY_MS)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["MOCK_MAX_DELAY_MS"],
        message: "must be >= MOCK_DELAY_MS",
      });
    const mode = env.PAYMENT_GATEWAY_MODE;
    if (mode === "mock" && env.NODE_ENV === "production")
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["PAYMENT_GATEWAY_MODE"],
        message: "mock gateway must not be used when NODE_ENV=production",
      });
    const mockOn = mode === "mock" || (mode === undefined && env.MOCK_PAYMENT_ENABLED);
    if (env.DEMO_TOOLS_ENABLED && (!mockOn || env.NODE_ENV === "production"))
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["DEMO_TOOLS_ENABLED"],
        message: "allowed only with the mock gateway and never when NODE_ENV=production",
      });
    if (env.MOCK_GATEWAY_FLOW === "interactive" && !mockOn)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["MOCK_GATEWAY_FLOW"],
        message: "interactive flow requires the mock gateway",
      });
    if (mode === "mock" && env.MOCK_GATEWAY_FLOW !== "auto" && !env.VNPAY_RETURN_URL)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["VNPAY_RETURN_URL"],
        message: "required for the interactive mock gateway (browser return)",
      });
    if (mode === "vnpay" || (mode === undefined && env.VNPAY_ENABLED)) {
      for (const key of [
        "VNPAY_TMN_CODE",
        "VNPAY_HASH_SECRET",
        "VNPAY_RETURN_URL",
        "VNPAY_IPN_URL",
      ] as const) {
        if (!env[key])
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [key],
            message: "required when VNPAY_ENABLED",
          });
      }
      if (!/^[A-Za-z0-9]{8}$/.test(env.VNPAY_TMN_CODE))
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["VNPAY_TMN_CODE"],
          message: "must be 8 alphanumeric characters",
        });
    }
  })
  .transform((env) => {
    // Cờ hiệu lực: mọi nơi khác chỉ đọc VNPAY_ENABLED / MOCK_PAYMENT_ENABLED / MOCK_GATEWAY_FLOW.
    const mode = env.PAYMENT_GATEWAY_MODE;
    const mockEnabled = mode === "mock" || (mode === undefined && env.MOCK_PAYMENT_ENABLED);
    return {
      ...env,
      VNPAY_ENABLED: mode === "vnpay" || (mode === undefined && env.VNPAY_ENABLED),
      MOCK_PAYMENT_ENABLED: mockEnabled,
      MOCK_GATEWAY_FLOW: (env.MOCK_GATEWAY_FLOW ?? (mode === "mock" ? "interactive" : "auto")) as
        "interactive" | "auto",
    };
  });

export type Env = z.infer<typeof envSchema>;
