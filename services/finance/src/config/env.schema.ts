import { authEnvShape, refineAuthEnv } from "@ticketing/auth-guard";
import { z } from "zod";
import { DEFAULT_PORT } from "../service.constants";

const secretKey = z
  .string()
  .regex(/^[A-Za-z0-9+/]{43}=$/)
  .refine((value) => Buffer.from(value, "base64").toString("base64") === value);

const keyRing = z.string().transform((value, context): Record<string, string> => {
  try {
    return z.record(z.string().regex(/^[A-Za-z0-9_-]{1,64}$/), secretKey).parse(JSON.parse(value));
  } catch {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Expected JSON with base64 256-bit keys",
    });
    return z.NEVER;
  }
});

/** Compose truyền biến chưa đặt dưới dạng chuỗi rỗng: coi như chưa cấu hình. */
const blankAsUndefined = (value: unknown): unknown => (value === "" ? undefined : value);

export const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().positive().default(DEFAULT_PORT),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
      .default("info"),
    DATABASE_URL: z.string().url(),
    VAT_RATE_TICKET: z.coerce.number().min(0).max(1).multipleOf(0.0001).default(0.1),
    VAT_RATE_MERCH: z.coerce.number().min(0).max(1).multipleOf(0.0001).default(0.1),
    PRICES_INCLUDE_VAT: z.enum(["true"]).default("true"),
    PLATFORM_FEE_RATE: z.coerce.number().min(0).max(1).multipleOf(0.0001).default(0.05),
    /** Phí nền tảng trên giá bán lại (mặc định 5%), snapshot vào từng payout lúc ghi nhận. */
    RESALE_PLATFORM_FEE_RATE: z.coerce.number().min(0).max(1).multipleOf(0.0001).default(0.05),
    PAYOUT_HOLD_HOURS: z.coerce.number().int().min(0).max(720).default(0),
    FINANCE_BANK_ENCRYPTION_KEYS: z.preprocess(blankAsUndefined, keyRing.optional()),
    FINANCE_BANK_ACTIVE_KEY_ID: z.preprocess(
      blankAsUndefined,
      z
        .string()
        .regex(/^[A-Za-z0-9_-]{1,64}$/)
        .optional(),
    ),
    FINANCE_WORKERS_ENABLED: z.enum(["true", "false"]).default("false"),
    KAFKA_BROKERS: z.string().min(1).default("localhost:9092"),
    EVENT_SERVICE_URL: z.string().url().default("http://localhost:3002"),
    INTERNAL_API_KEY: z.string().min(16).optional(),
    FINANCE_POLL_MS: z.coerce.number().int().min(100).default(1000),
    INVOICE_WORKER_ENABLED: z.enum(["true", "false"]).default("false"),
    INVOICE_POLL_MS: z.coerce.number().int().min(100).default(1000),
    INVOICE_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
    INVOICE_TIMEOUT_MS: z.coerce.number().int().positive().max(60000).default(5000),
    INVOICE_LEASE_MS: z.coerce.number().int().positive().max(300000).default(30000),
    INVOICE_RETRY_BASE_MS: z.coerce.number().int().positive().default(1000),
    INVOICE_RETRY_MAX_MS: z.coerce.number().int().positive().max(3600000).default(60000),
    /** Đặt biến này mới bật OpenTelemetry. */
    OTEL_EXPORTER_OTLP_ENDPOINT: z.string().url().optional(),
    ...authEnvShape,
  })
  .superRefine((env, ctx) => {
    refineAuthEnv(env, ctx);
    if (env.INVOICE_LEASE_MS <= env.INVOICE_TIMEOUT_MS)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["INVOICE_LEASE_MS"],
        message: "Must exceed provider timeout",
      });
    if (env.INVOICE_RETRY_MAX_MS < env.INVOICE_RETRY_BASE_MS)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["INVOICE_RETRY_MAX_MS"],
        message: "Must be at least retry base",
      });
    if (env.FINANCE_WORKERS_ENABLED === "true" && !env.INTERNAL_API_KEY)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["INTERNAL_API_KEY"],
        message: "Required for seat-class prefetch",
      });
    if (Boolean(env.FINANCE_BANK_ENCRYPTION_KEYS) !== Boolean(env.FINANCE_BANK_ACTIVE_KEY_ID)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["FINANCE_BANK_ACTIVE_KEY_ID"],
        message: "Configure both FINANCE_BANK_ENCRYPTION_KEYS and FINANCE_BANK_ACTIVE_KEY_ID",
      });
    } else if (
      env.FINANCE_BANK_ENCRYPTION_KEYS &&
      env.FINANCE_BANK_ACTIVE_KEY_ID &&
      !Object.hasOwn(env.FINANCE_BANK_ENCRYPTION_KEYS, env.FINANCE_BANK_ACTIVE_KEY_ID)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["FINANCE_BANK_ACTIVE_KEY_ID"],
        message: "FINANCE_BANK_ACTIVE_KEY_ID must exist in FINANCE_BANK_ENCRYPTION_KEYS",
      });
    }
    if (
      env.NODE_ENV === "production" &&
      (!env.FINANCE_BANK_ENCRYPTION_KEYS || !env.FINANCE_BANK_ACTIVE_KEY_ID)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["FINANCE_BANK_ENCRYPTION_KEYS"],
        message: "Production requires bank account encryption keys",
      });
    }
  });

export type Env = z.infer<typeof envSchema>;
