import { authEnvShape, refineAuthEnv } from "@ticketing/auth-guard";
import { z } from "zod";
import { DEFAULT_PORT } from "../service.constants";

export const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().positive().default(DEFAULT_PORT),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
      .default("info"),
    DATABASE_URL: z.string().url(),
    /** Đặt biến này mới bật OpenTelemetry. */
    OTEL_EXPORTER_OTLP_ENDPOINT: z.string().url().optional(),
    /** Bật nhận sự kiện từ Kafka và gửi email. */
    NOTIFICATION_WORKERS_ENABLED: z.enum(["true", "false"]).default("false"),
    KAFKA_BROKERS: z
      .string()
      .regex(/^[^,\s]+(?::\d+)?(\s*,\s*[^,\s]+(?::\d+)?)*$/)
      .default("localhost:9092"),
    // Mặc định là Mailpit (dev). Production luôn bắt buộc TLS.
    SMTP_HOST: z.string().min(1).default("localhost"),
    SMTP_PORT: z.coerce.number().int().positive().default(1025),
    SMTP_USER: z.string().min(1).optional(),
    SMTP_PASSWORD: z.string().min(1).optional(),
    SMTP_FROM: z.string().min(1).default("VENTIX <no-reply@ventix.test>"),
    /** Địa chỉ web, để tạo link trong email. */
    WEB_BASE_URL: z.string().url().default("http://localhost:5173"),
    /** identity-service gọi thẳng (không qua Kong) để lấy email của người đang đăng nhập. */
    IDENTITY_INTERNAL_URL: z.string().url().default("http://localhost:3001"),
    /** event và merch gọi thẳng: lấy tên sự kiện, hạng vé và sản phẩm cho biên nhận trong email. */
    EVENT_INTERNAL_URL: z.string().url().default("http://localhost:3002"),
    MERCH_INTERNAL_URL: z.string().url().default("http://localhost:3007"),
    ...authEnvShape,
  })
  .superRefine((env, ctx) => refineAuthEnv(env, ctx));

export type Env = z.infer<typeof envSchema>;
