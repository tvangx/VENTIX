import { loadEnv } from "@ticketing/common";
import { envSchema } from "./env.schema";
import { randomBytes } from "node:crypto";

const base = {
  DATABASE_URL: "postgresql://svc_user:svc_dev@localhost:5432/svc_db",
  AUTH_ISSUER: "https://identity.test",
  AUTH_AUDIENCE: "ticketing-api",
  AUTH_JWKS_URI: "http://localhost:3001/.well-known/jwks.json",
  PORT: "3099",
};

describe("envSchema", () => {
  it("bounds package TTL and ticket counts", () => {
    const env = envSchema.parse(base);
    expect(env.TICKET_PACKAGE_TTL_SECONDS).toBe(14400);
    expect(env.TICKET_PACKAGE_MAX_TICKETS).toBe(10000);
    for (const value of [0, 59, 28801, 1.5])
      expect(() => envSchema.parse({ ...base, TICKET_PACKAGE_TTL_SECONDS: value })).toThrow();
    for (const value of [0, 100001, 1.5])
      expect(() => envSchema.parse({ ...base, TICKET_PACKAGE_MAX_TICKETS: value })).toThrow();
  });

  it("validates NFT timeouts, retries and provider independently from ticket secrets", () => {
    expect(envSchema.parse({ ...base, NFT_WORKER_ENABLED: "true" }).NFT_PROVIDER).toBe("MOCK");
    for (const invalid of [
      { NFT_MAX_ATTEMPTS: 0 },
      { NFT_MAX_ATTEMPTS: 21 },
      { NFT_POLL_MS: 0 },
      { NFT_TIMEOUT_MS: 30000, NFT_LEASE_MS: 30000 },
      { NFT_RETRY_BASE_MS: 1000, NFT_RETRY_MAX_MS: 100 },
      { NFT_PROVIDER: "POLYGON" },
    ])
      expect(() => envSchema.parse({ ...base, ...invalid })).toThrow();
  });
  it("bounds public verification rate configuration", () => {
    expect(envSchema.parse(base).VERIFY_RATE_PER_PEER).toBe(60);
    for (const invalid of [
      { VERIFY_RATE_PER_PEER: 0 },
      { VERIFY_RATE_TOTAL: 100001 },
      { VERIFY_RATE_WINDOW_MS: 0 },
    ])
      expect(() => envSchema.parse({ ...base, ...invalid })).toThrow();
  });
  it("requires an active 256-bit key before enabling ticket issuance", () => {
    expect(() => envSchema.parse({ ...base, TICKET_WORKERS_ENABLED: "true" })).toThrow();
    const keys = JSON.stringify({ local: randomBytes(32).toString("base64") });
    expect(
      envSchema.parse({
        ...base,
        TICKET_WORKERS_ENABLED: "true",
        TICKET_ENCRYPTION_KEYS: keys,
        TICKET_ACTIVE_KEY_ID: "local",
      }).TICKET_ACTIVE_KEY_ID,
    ).toBe("local");
    expect(() =>
      envSchema.parse({ ...base, TICKET_ENCRYPTION_KEYS: keys, TICKET_ACTIVE_KEY_ID: "missing" }),
    ).toThrow();
    for (const invalid of ["not-json", JSON.stringify({ local: "short" }), "{}", "[]"]) {
      expect(() =>
        envSchema.parse({
          ...base,
          TICKET_ENCRYPTION_KEYS: invalid,
          TICKET_ACTIVE_KEY_ID: "local",
        }),
      ).toThrow();
    }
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

  it("treats blank ticket key variables from compose as unset", () => {
    const env = envSchema.parse({ ...base, TICKET_ACTIVE_KEY_ID: "", TICKET_ENCRYPTION_KEYS: "" });
    expect(env.TICKET_ACTIVE_KEY_ID).toBeUndefined();
    expect(env.TICKET_ENCRYPTION_KEYS).toBeUndefined();
    expect(() =>
      envSchema.parse({
        ...base,
        TICKET_WORKERS_ENABLED: "true",
        TICKET_ACTIVE_KEY_ID: "",
        TICKET_ENCRYPTION_KEYS: "",
      }),
    ).toThrow(/TICKET_ACTIVE_KEY_ID/);
  });
});

describe("ADR-0037 NFT provider configuration", () => {
  const base = {
    DATABASE_URL: "postgresql://ticket_user:x@localhost:5432/ticket_db",
    AUTH_ISSUER: "https://identity.ticketing.local",
    AUTH_AUDIENCE: "ticketing-api",
    AUTH_JWKS_URI: "http://localhost:3001/.well-known/jwks.json",
  };
  const amoy = {
    ...base,
    NFT_PROVIDER: "AMOY",
    NFT_WORKER_ENABLED: "true",
    NFT_RPC_URL: "https://polygon-amoy.drpc.org",
    NFT_CONTRACT_ADDRESS: `0x${"a".repeat(40)}`,
    NFT_PRIVATE_KEY: `0x${"1".repeat(64)}`,
    NFT_HOLDER_SECRET: "h".repeat(32),
    PINATA_JWT: "j".repeat(32),
  };

  it("keeps MOCK as the default and accepts blank AMOY variables", () => {
    const env = envSchema.parse({ ...base, NFT_PRIVATE_KEY: "", PINATA_JWT: "" });
    expect(env.NFT_PROVIDER).toBe("MOCK");
  });

  it("requires every AMOY secret only when the worker is enabled", () => {
    expect(envSchema.safeParse(amoy).success).toBe(true);
    expect(envSchema.safeParse({ ...base, NFT_PROVIDER: "AMOY" }).success).toBe(true);
    for (const key of [
      "NFT_RPC_URL",
      "NFT_CONTRACT_ADDRESS",
      "NFT_PRIVATE_KEY",
      "NFT_HOLDER_SECRET",
      "PINATA_JWT",
    ]) {
      const result = envSchema.safeParse({ ...amoy, [key]: "" });
      expect(result.success ? [] : result.error.issues.map((issue) => issue.path[0])).toEqual([
        key,
      ]);
    }
  });
});
