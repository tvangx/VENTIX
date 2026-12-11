import { authEnvShape, refineAuthEnv } from "@ticketing/auth-guard";
import { z } from "zod";
import { DEFAULT_PORT } from "../service.constants";

/** Compose truyền biến chưa đặt dưới dạng chuỗi rỗng: coi như chưa cấu hình. */
const blankAsUndefined = (value: unknown): unknown => (value === "" ? undefined : value);

const bool = z.enum(["true", "false"]).transform((value) => value === "true");

/** Số chiều embedding được chốt ở ADR-0026 (cột `vector(768)`); đổi số này cần migration mới. */
export const EMBEDDING_DIM = 768;

/** Biến được phép đọc từ file `<K>_FILE` (Docker secret); xem `loadEnv` trong `@ticketing/common`. */
export const FILE_ENV_VARS = ["GEMINI_API_KEY"] as const;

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
    /** Công tắc suy giảm (ADR-0026 quyết định 9): `false` → mọi API /v1 trả 503 AI_DEGRADED. */
    AI_ENABLED: bool.default("true"),
    AI_RETRY_AFTER_S: z.coerce.number().int().min(1).max(3600).default(60),
    /** Mặc định `mock`: test/CI/load test không bao giờ gọi API thật (AI_PLAN §10). */
    LLM_PROVIDER: z.enum(["gemini", "mock"]).default("mock"),
    GEMINI_API_KEY: z.preprocess(blankAsUndefined, z.string().min(1).optional()),
    LLM_MODEL: z.string().min(1).default("gemini-3.5-flash-lite"),
    EMBEDDING_MODEL: z.string().min(1).default("gemini-embedding-2"),
    EMBEDDING_DIM: z.coerce.number().int().pipe(z.literal(EMBEDDING_DIM)).default(EMBEDDING_DIM),
    /**
     * Fixture vector Gemini đã lưu (AI-12) cho eval trong CI: tra theo sha256, không gọi API.
     * Chỉ dùng với LLM_PROVIDER=mock, cấm ở production. Bỏ trống: Embedder theo LLM_PROVIDER.
     */
    EMBEDDING_FIXTURE_PATH: z.preprocess(blankAsUndefined, z.string().min(1).optional()),
    /** Trần tổng token (vào + ra) mỗi ngày UTC cho mọi lượt gọi LLM và embedding. */
    LLM_DAILY_TOKEN_BUDGET: z.coerce.number().int().positive().default(200_000),
    LLM_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(16).max(8192).default(512),
    LLM_TIMEOUT_MS: z.coerce.number().int().min(100).max(60_000).default(8000),
    LLM_CB_FAILURES: z.coerce.number().int().min(1).max(100).default(5),
    LLM_CB_COOLDOWN_MS: z.coerce.number().int().min(100).max(600_000).default(30_000),
    /** Retry có giới hạn cho lỗi tạm thời (5xx/429/mạng), backoff lũy thừa + full jitter (AI_PLAN §10). */
    LLM_RETRY_MAX: z.coerce.number().int().min(0).max(3).default(1),
    LLM_RETRY_BASE_MS: z.coerce.number().int().min(10).max(10_000).default(250),
    LLM_RETRY_MAX_DELAY_MS: z.coerce.number().int().min(10).max(30_000).default(2000),
    /** Trần tổng ký tự system + prompt mỗi lượt LLM; vượt thì 422 AI_INPUT_TOO_LONG. */
    LLM_MAX_INPUT_CHARS: z.coerce.number().int().min(100).max(200_000).default(24_000),
    /** Trần ký tự mỗi đoạn embedding (model cắt âm thầm khi quá 8.192 token). */
    EMBED_MAX_INPUT_CHARS: z.coerce.number().int().min(100).max(30_000).default(8000),
    /** Số đoạn tối đa mỗi lượt gọi embedding; danh sách dài hơn được chia lô. */
    EMBED_MAX_BATCH: z.coerce.number().int().min(1).max(100).default(50),
    /**
     * Nghỉ tối thiểu giữa hai lượt gọi embedding khi index kho tri thức (AI-05), ms, để không vượt
     * giới hạn tốc độ bậc miễn phí. Bỏ trống: 1000, trừ NODE_ENV=test (0).
     */
    KB_EMBED_PAUSE_MS: z.preprocess(
      blankAsUndefined,
      z.coerce.number().int().min(0).max(60_000).optional(),
    ),
    /** Số đoạn tài liệu truy xuất cho mỗi câu hỏi chat (AI-06). */
    CHAT_TOP_K: z.coerce.number().int().min(1).max(20).default(5),
    /** Số cặp hỏi-đáp gần nhất nạp cho hội thoại nhiều lượt (AI-19). 0 = tắt viết lại nhiều lượt. */
    CHAT_HISTORY_TURNS: z.coerce.number().int().min(0).max(10).default(4),
    /**
     * Ngưỡng từ chối (AI-06): đạt khi cosine nhánh vector ≥ CHAT_MIN_VECTOR_SCORE HOẶC độ phủ từ khóa
     * ≥ CHAT_MIN_LEXICAL_COVERAGE. Giá trị khởi đầu, CHƯA hiệu chỉnh (AI-07 hiệu chỉnh trên tập riêng).
     */
    CHAT_MIN_VECTOR_SCORE: z.coerce.number().gt(0).max(1).default(0.6),
    CHAT_MIN_LEXICAL_COVERAGE: z.coerce.number().gt(0).max(1).default(0.5),
    /** Link "liên hệ hỗ trợ" khi chatbot từ chối: route của web app (`/...`) hoặc URL http(s). */
    CHAT_SUPPORT_URL: z
      .string()
      .regex(/^(?:\/[^\s]*|https?:\/\/\S+)$/, "CHAT_SUPPORT_URL must be a /path or http(s) URL")
      .default("/about#lien-he"),
    /** Chu kỳ job xóa lịch sử chat hết hạn, giây. 0 = tắt. Bỏ trống: 3600, trừ NODE_ENV=test (0). */
    CHAT_PURGE_INTERVAL_S: z.preprocess(
      blankAsUndefined,
      z.coerce.number().int().min(0).max(86_400).optional(),
    ),
    /** Gốc REST catalog công khai (event/merch qua Kong) để AI-02 lấy nội dung sự kiện. */
    CATALOG_BASE_URL: z.string().url().default("http://localhost:8000"),
    /** Timeout mỗi lượt gọi REST catalog (chạy trong transaction Inbox nên phải ngắn). */
    CATALOG_TIMEOUT_MS: z.coerce.number().int().min(100).max(30_000).default(3000),
    /**
     * Gốc API (Kong) cho công cụ chỉ đọc của chatbot (AI-14): `GET /api/ticket/v1/tickets`,
     * `GET /api/booking/v1/orders/:id`, gọi bằng JWT của người dùng. Bỏ trống: dùng CATALOG_BASE_URL.
     */
    CHAT_TOOL_BASE_URL: z.preprocess(blankAsUndefined, z.string().url().optional()),
    /** Timeout mỗi lượt gọi công cụ chỉ đọc. */
    CHAT_TOOL_TIMEOUT_MS: z.coerce.number().int().min(100).max(30_000).default(3000),
    /** Số lượt gọi công cụ chỉ đọc tối đa mỗi người dùng mỗi phút (trong bộ nhớ, một instance). */
    CHAT_TOOL_RATE_LIMIT_PER_MIN: z.coerce.number().int().min(1).max(600).default(10),
    /**
     * Số lượt nháp mô tả / tóm tắt bán vé tối đa mỗi organizer mỗi phút (AI-15; trong bộ nhớ, một
     * instance). Tóm tắt gọi finance qua CHAT_TOOL_BASE_URL bằng JWT của organizer.
     */
    ORGANIZER_AI_RATE_LIMIT_PER_MIN: z.coerce.number().int().min(1).max(600).default(5),
    KAFKA_BROKERS: z
      .string()
      .default("localhost:9092")
      .transform((value) => value.split(",").map((broker) => broker.trim()))
      .refine(
        (brokers) => brokers.length > 0 && brokers.every((broker) => /^[^\s:,]+:\d+$/.test(broker)),
        "KAFKA_BROKERS must contain host:port entries",
      ),
    /** Bật consumer ingest (AI-02). Bỏ trống: bật, trừ NODE_ENV=test (test HTTP không cần Kafka). */
    AI_INGEST_ENABLED: z.preprocess(blankAsUndefined, bool.optional()),
    /** Tổng số lần thử handler Inbox trước khi đưa message vào DLQ. */
    AI_INGEST_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(8),
    /**
     * Trần backoff giữa hai lượt thử (full jitter, bắt đầu từ 1 s). Lỗi catalog thường là tạm thời
     * (Kong 429, event/merch đang khởi động), nên phải chờ đủ lâu trước khi đưa vào DLQ.
     */
    AI_INGEST_MAX_BACKOFF_MS: z.coerce.number().int().min(10).max(300_000).default(30_000),
    /**
     * Chu kỳ job tính sẵn gợi ý (AI-03), giây. 0 = tắt hẹn giờ (vẫn chạy được bằng `pnpm reco:rebuild`).
     * Bỏ trống: 600, trừ NODE_ENV=test (0, để test tự gọi job).
     */
    RECO_REFRESH_INTERVAL_S: z.preprocess(
      blankAsUndefined,
      z.coerce.number().int().min(0).max(86_400).optional(),
    ),
    /**
     * Nghỉ giữa hai lô embedding item trong job gợi ý (AI-18), ms, để không vượt giới hạn tốc độ
     * bậc miễn phí. Đo ngày 2026-12-11: gemini-embedding-2 bậc miễn phí chặn 429 sau khoảng 100 đoạn/phút,
     * nên lô 50 cần nghỉ khoảng 30 s. Bỏ trống: 30000, trừ NODE_ENV=test (0).
     */
    RECO_EMBED_PAUSE_MS: z.preprocess(
      blankAsUndefined,
      z.coerce.number().int().min(0).max(60_000).optional(),
    ),
    /** Đặt biến này mới bật OpenTelemetry. */
    OTEL_EXPORTER_OTLP_ENDPOINT: z.string().url().optional(),
    ...authEnvShape,
  })
  .superRefine((env, ctx) => {
    refineAuthEnv(env, ctx);
    if (env.LLM_PROVIDER === "gemini" && !env.GEMINI_API_KEY) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["GEMINI_API_KEY"],
        message: "GEMINI_API_KEY or GEMINI_API_KEY_FILE is required when LLM_PROVIDER=gemini",
      });
    }
    if (
      env.EMBEDDING_FIXTURE_PATH &&
      (env.LLM_PROVIDER !== "mock" || env.NODE_ENV === "production")
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["EMBEDDING_FIXTURE_PATH"],
        message: "EMBEDDING_FIXTURE_PATH is only allowed with LLM_PROVIDER=mock outside production",
      });
    }
    if (env.NODE_ENV === "test" && env.LLM_PROVIDER !== "mock") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["LLM_PROVIDER"],
        message: "tests must use LLM_PROVIDER=mock",
      });
    }
  })
  .transform((env) => ({
    ...env,
    AI_INGEST_ENABLED: env.AI_INGEST_ENABLED ?? env.NODE_ENV !== "test",
    RECO_REFRESH_INTERVAL_S: env.RECO_REFRESH_INTERVAL_S ?? (env.NODE_ENV === "test" ? 0 : 600),
    KB_EMBED_PAUSE_MS: env.KB_EMBED_PAUSE_MS ?? (env.NODE_ENV === "test" ? 0 : 1000),
    RECO_EMBED_PAUSE_MS: env.RECO_EMBED_PAUSE_MS ?? (env.NODE_ENV === "test" ? 0 : 30_000),
    CHAT_PURGE_INTERVAL_S: env.CHAT_PURGE_INTERVAL_S ?? (env.NODE_ENV === "test" ? 0 : 3600),
  }));

export type Env = z.infer<typeof envSchema>;
