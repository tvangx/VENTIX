import { randomBytes } from "node:crypto";
import { loadEnv } from "@ticketing/common";
import { envSchema } from "./env.schema";

const base = {
  DATABASE_URL: "postgresql://svc_user:svc_dev@localhost:5432/svc_db",
  AUTH_ISSUER: "https://identity.test",
  AUTH_AUDIENCE: "ticketing-api",
  AUTH_JWKS_URI: "http://localhost:3001/.well-known/jwks.json",
  PORT: "3099",
};

const sampleKey = randomBytes(32).toString("base64");

describe("envSchema", () => {
  it("validates invoice retry and lease bounds and defaults worker off", () => {
    expect(loadEnv(envSchema, base).INVOICE_WORKER_ENABLED).toBe("false");
    expect(() => loadEnv(envSchema, { ...base, INVOICE_LEASE_MS: "5000" })).toThrow(
      /INVOICE_LEASE_MS/,
    );
    expect(() => loadEnv(envSchema, { ...base, INVOICE_RETRY_MAX_MS: "10" })).toThrow(
      /INVOICE_RETRY_MAX_MS/,
    );
    expect(() => loadEnv(envSchema, { ...base, INVOICE_MAX_ATTEMPTS: "0" })).toThrow(
      /INVOICE_MAX_ATTEMPTS/,
    );
  });
  it("từ chối VAT-exclusive theo quyết định T-402, không coi chuỗi false là truthy", () => {
    expect(() => loadEnv(envSchema, { ...base, PRICES_INCLUDE_VAT: "false" })).toThrow(
      /PRICES_INCLUDE_VAT/,
    );
    expect(() => loadEnv(envSchema, { ...base, VAT_RATE_TICKET: "0.12345" })).toThrow(
      /VAT_RATE_TICKET/,
    );
    expect(() => loadEnv(envSchema, { ...base, FINANCE_WORKERS_ENABLED: "true" })).toThrow(
      /INTERNAL_API_KEY/,
    );
    expect(loadEnv(envSchema, base).PRICES_INCLUDE_VAT).toBe("true");
  });
  it("coi khóa mã hóa ngân hàng rỗng (compose chưa đặt biến) là chưa cấu hình", () => {
    const env = loadEnv(envSchema, {
      ...base,
      FINANCE_BANK_ENCRYPTION_KEYS: "",
      FINANCE_BANK_ACTIVE_KEY_ID: "",
    });
    expect(env.FINANCE_BANK_ENCRYPTION_KEYS).toBeUndefined();
    expect(env.FINANCE_BANK_ACTIVE_KEY_ID).toBeUndefined();
  });
  it("validates T-406 platform fee rate, payout hold hours, and bank encryption key ring", () => {
    const defaults = loadEnv(envSchema, base);
    expect(defaults.PLATFORM_FEE_RATE).toBe(0.05);
    expect(defaults.PAYOUT_HOLD_HOURS).toBe(0);

    expect(() => loadEnv(envSchema, { ...base, PLATFORM_FEE_RATE: "0.12345" })).toThrow(
      /PLATFORM_FEE_RATE/,
    );
    expect(() => loadEnv(envSchema, { ...base, PLATFORM_FEE_RATE: "1.1" })).toThrow(
      /PLATFORM_FEE_RATE/,
    );
    expect(() => loadEnv(envSchema, { ...base, PAYOUT_HOLD_HOURS: "-1" })).toThrow(
      /PAYOUT_HOLD_HOURS/,
    );
    expect(() =>
      loadEnv(envSchema, {
        ...base,
        FINANCE_BANK_ENCRYPTION_KEYS: JSON.stringify({ k1: sampleKey }),
      }),
    ).toThrow(/FINANCE_BANK_ACTIVE_KEY_ID/);
    expect(() =>
      loadEnv(envSchema, {
        ...base,
        FINANCE_BANK_ENCRYPTION_KEYS: JSON.stringify({ k1: sampleKey }),
        FINANCE_BANK_ACTIVE_KEY_ID: "missing",
      }),
    ).toThrow(/FINANCE_BANK_ACTIVE_KEY_ID/);
    expect(() =>
      loadEnv(envSchema, {
        ...base,
        NODE_ENV: "production",
      }),
    ).toThrow(/FINANCE_BANK_ENCRYPTION_KEYS/);

    const prod = loadEnv(envSchema, {
      ...base,
      NODE_ENV: "production",
      FINANCE_BANK_ENCRYPTION_KEYS: JSON.stringify({ k1: sampleKey }),
      FINANCE_BANK_ACTIVE_KEY_ID: "k1",
    });
    expect(prod.FINANCE_BANK_ACTIVE_KEY_ID).toBe("k1");
  });
  it("accepts a valid configuration and applies defaults", () => {
    const env = loadEnv(envSchema, base);
    expect(env.PORT).toBe(3099);
    expect(env.NODE_ENV).toBe("development");
    expect(env.LOG_LEVEL).toBe("info");
    expect(env.OTEL_EXPORTER_OTLP_ENDPOINT).toBeUndefined();
  });

  it("fails fast when DATABASE_URL is missing", () => {
    expect(() => loadEnv(envSchema, { ...base, DATABASE_URL: undefined })).toThrow(/DATABASE_URL/);
  });

  it("requires JWKS or a public key", () => {
    expect(() => loadEnv(envSchema, { ...base, AUTH_JWKS_URI: undefined })).toThrow(
      /AUTH_JWKS_URI/,
    );
  });

  it("rejects AUTH_PUBLIC_KEY_PEM in production", () => {
    expect(() =>
      loadEnv(envSchema, {
        ...base,
        NODE_ENV: "production",
        AUTH_PUBLIC_KEY_PEM: "pem",
        AUTH_JWKS_URI: undefined,
      }),
    ).toThrow(/AUTH_PUBLIC_KEY_PEM/);
  });
});
