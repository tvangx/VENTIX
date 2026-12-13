import { authEnvShape, refineAuthEnv } from "@ticketing/auth-guard";
import { z } from "zod";
import { DEFAULT_PORT } from "../service.constants";

const encryptionKeys = z.string().transform((value, context): Record<string, string> => {
  try {
    return z
      .record(
        z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
        z
          .string()
          .regex(/^[A-Za-z0-9+/]{43}=$/)
          .refine(
            (key) =>
              Buffer.from(key, "base64").length === 32 &&
              Buffer.from(key, "base64").toString("base64") === key,
          ),
      )
      .parse(JSON.parse(value));
  } catch {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Expected a JSON key ring of canonical base64 32-byte keys",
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
    LOG_FILE_PATH: z.string().min(1).optional(),
    LOG_FILE_MAX_BYTES: z.coerce.number().int().min(1024).default(10_485_760),
    LOG_FILE_MAX_FILES: z.coerce.number().int().min(1).max(10).default(3),
    DATABASE_URL: z.string().url(),
    TICKET_WORKERS_ENABLED: z.enum(["true", "false"]).default("false"),
    INTERNAL_API_KEY: z.string().min(16).optional(),
    TICKET_PACKAGE_TTL_SECONDS: z.coerce.number().int().min(60).max(1800).default(600),
    TICKET_PACKAGE_MAX_TICKETS: z.coerce.number().int().min(1).max(100000).default(10000),
    NFT_WORKER_ENABLED: z.enum(["true", "false"]).default("false"),
    NFT_PROVIDER: z.enum(["MOCK", "AMOY"]).default("MOCK"),
    NFT_RPC_URL: z.preprocess(blankAsUndefined, z.string().url().optional()),
    NFT_CHAIN_ID: z.coerce.number().int().positive().default(80002),
    NFT_CONTRACT_ADDRESS: z.preprocess(
      blankAsUndefined,
      z
        .string()
        .regex(/^0x[0-9a-fA-F]{40}$/)
        .optional(),
    ),
    NFT_PRIVATE_KEY: z.preprocess(
      blankAsUndefined,
      z
        .string()
        .regex(/^0x[0-9a-fA-F]{64}$/)
        .optional(),
    ),
    NFT_HOLDER_SECRET: z.preprocess(blankAsUndefined, z.string().min(32).optional()),
    PINATA_JWT: z.preprocess(blankAsUndefined, z.string().min(16).optional()),
    NFT_EXPLORER_URL: z.string().url().default("https://amoy.polygonscan.com"),
    NFT_MIN_PRIORITY_FEE_GWEI: z.coerce.number().int().min(0).max(1000).default(30),
    NFT_MAX_FEE_GWEI: z.coerce.number().int().min(1).max(10000).default(200),
    NFT_PENDING_DELAY_MS: z.coerce.number().int().min(10).max(600000).default(5000),
    NFT_TX_STUCK_MS: z.coerce.number().int().min(10).max(3600000).default(120000),
    NFT_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
    NFT_POLL_MS: z.coerce.number().int().min(10).max(60000).default(1000),
    NFT_TIMEOUT_MS: z.coerce.number().int().min(10).max(60000).default(10000),
    NFT_LEASE_MS: z.coerce.number().int().min(100).max(300000).default(30000),
    NFT_RETRY_BASE_MS: z.coerce.number().int().min(10).max(60000).default(1000),
    NFT_RETRY_MAX_MS: z.coerce.number().int().min(10).max(3600000).default(60000),
    VERIFY_RATE_PER_PEER: z.coerce.number().int().min(1).max(10000).default(60),
    VERIFY_RATE_TOTAL: z.coerce.number().int().min(1).max(100000).default(1000),
    VERIFY_RATE_WINDOW_MS: z.coerce.number().int().min(1000).max(3600000).default(60000),
    KAFKA_BROKERS: z
      .string()
      .regex(/^[^,\s]+(?::\d+)?(\s*,\s*[^,\s]+(?::\d+)?)*$/)
      .default("localhost:9092"),
    TICKET_ENCRYPTION_KEYS: z.preprocess(blankAsUndefined, encryptionKeys.optional()),
    TICKET_ACTIVE_KEY_ID: z.preprocess(
      blankAsUndefined,
      z
        .string()
        .regex(/^[A-Za-z0-9_-]{1,64}$/)
        .optional(),
    ),
    /** Đặt biến này mới bật OpenTelemetry. */
    OTEL_EXPORTER_OTLP_ENDPOINT: z.string().url().optional(),
    ...authEnvShape,
  })
  .superRefine((env, ctx) => {
    refineAuthEnv(env, ctx);
    if (env.NFT_PROVIDER === "AMOY" && env.NFT_WORKER_ENABLED === "true") {
      for (const key of [
        "NFT_RPC_URL",
        "NFT_CONTRACT_ADDRESS",
        "NFT_PRIVATE_KEY",
        "NFT_HOLDER_SECRET",
        "PINATA_JWT",
      ] as const) {
        if (!env[key]) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [key],
            message: "Required when NFT_PROVIDER=AMOY",
          });
        }
      }
    }
    if (env.NFT_LEASE_MS <= env.NFT_TIMEOUT_MS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["NFT_LEASE_MS"],
        message: "Lease must exceed provider timeout",
      });
    }
    if (env.NFT_RETRY_MAX_MS < env.NFT_RETRY_BASE_MS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["NFT_RETRY_MAX_MS"],
        message: "Retry maximum must be at least its base",
      });
    }
    if (
      env.TICKET_WORKERS_ENABLED === "true" ||
      env.TICKET_ENCRYPTION_KEYS ||
      env.TICKET_ACTIVE_KEY_ID
    ) {
      if (
        !env.TICKET_ACTIVE_KEY_ID ||
        !env.TICKET_ENCRYPTION_KEYS ||
        !Object.hasOwn(env.TICKET_ENCRYPTION_KEYS, env.TICKET_ACTIVE_KEY_ID)
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["TICKET_ACTIVE_KEY_ID"],
          message: "An active key present in TICKET_ENCRYPTION_KEYS is required",
        });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;
