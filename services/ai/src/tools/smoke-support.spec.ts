import { resolve } from "node:path";
import { loadEnv } from "@ticketing/common";
import { FILE_ENV_VARS, envSchema } from "../config/env.schema";
import { describeSmokeFailure, resolveDotenvPath, withSmokeDefaults } from "./smoke-support";

describe("resolveDotenvPath", () => {
  const serviceRoot = resolve("/repo/services/ai");
  const serviceEnv = resolve(serviceRoot, ".env");
  const rootEnv = resolve("/repo/.env");

  it("prefers DOTENV_CONFIG_PATH when set", () => {
    expect(
      resolveDotenvPath(serviceRoot, { DOTENV_CONFIG_PATH: "/x/custom.env" }, () => true),
    ).toBe("/x/custom.env");
  });

  it("uses services/ai/.env when it exists", () => {
    expect(resolveDotenvPath(serviceRoot, {}, () => true)).toBe(serviceEnv);
  });

  it("falls back to the repo root .env when services/ai/.env is missing", () => {
    expect(resolveDotenvPath(serviceRoot, {}, (p) => p === rootEnv)).toBe(rootEnv);
  });

  it("returns undefined when neither file exists", () => {
    expect(resolveDotenvPath(serviceRoot, {}, () => false)).toBeUndefined();
  });
});

describe("describeSmokeFailure", () => {
  const base = {
    DATABASE_URL: "postgresql://u:p@localhost:5433/ai_db",
    AUTH_ISSUER: "https://identity.test",
    AUTH_AUDIENCE: "ticketing-api",
    AUTH_PUBLIC_KEY_PEM: "-----BEGIN PUBLIC KEY-----\nx\n-----END PUBLIC KEY-----",
  };

  function envError(source: Record<string, string>): unknown {
    try {
      loadEnv(envSchema, source, { fileVars: FILE_ENV_VARS });
    } catch (error: unknown) {
      return error;
    }
    throw new Error("expected loadEnv to fail");
  }

  it("prints the reason code of AI errors", () => {
    expect(describeSmokeFailure({ reason: "LLM_UNAVAILABLE" })).toBe("LLM_UNAVAILABLE");
  });

  it("names the conflicting key variables without printing the key", () => {
    const secret = "AIzaSy-fake-key-for-test-only";
    const out = describeSmokeFailure(
      envError({ ...base, GEMINI_API_KEY: secret, GEMINI_API_KEY_FILE: "/tmp/k" }),
    );
    expect(out).toBe(
      "INVALID_ENV: GEMINI_API_KEY (set either GEMINI_API_KEY or GEMINI_API_KEY_FILE, not both)",
    );
    expect(out).not.toContain(secret);
    expect(out).not.toContain("/tmp/k");
  });

  it("lists missing variables by name only", () => {
    const out = describeSmokeFailure(envError({ LLM_PROVIDER: "gemini" }));
    expect(out).toBe("INVALID_ENV: DATABASE_URL, AUTH_ISSUER, AUTH_AUDIENCE");
  });

  it("names GEMINI_API_KEY when gemini is selected without a key", () => {
    const out = describeSmokeFailure(envError({ ...base, LLM_PROVIDER: "gemini" }));
    expect(out).toMatch(/^INVALID_ENV: .*GEMINI_API_KEY/);
  });

  it("never echoes a rejected value from a zod message", () => {
    const out = describeSmokeFailure(envError({ ...base, LLM_PROVIDER: "leaky-value-123" }));
    expect(out).toContain("LLM_PROVIDER");
    expect(out).not.toContain("leaky-value-123");
  });

  it("falls back to UNEXPECTED for other errors", () => {
    expect(describeSmokeFailure(new Error("boom with config"))).toBe("UNEXPECTED");
    expect(describeSmokeFailure("x")).toBe("UNEXPECTED");
  });
});

describe("withSmokeDefaults", () => {
  it("lets smoke:llm run with only the Gemini settings (DB/auth are unused)", () => {
    const env = loadEnv(
      envSchema,
      withSmokeDefaults({ LLM_PROVIDER: "gemini", GEMINI_API_KEY: "fake-key-for-test" }),
      { fileVars: FILE_ENV_VARS },
    );
    expect(env.LLM_PROVIDER).toBe("gemini");
    expect(env.DATABASE_URL).toContain("unused.invalid");
  });

  it("never overrides values that are already set", () => {
    const out = withSmokeDefaults({
      DATABASE_URL: "postgresql://real@localhost:5433/ai_db",
      AUTH_ISSUER: "https://identity.test",
      AUTH_AUDIENCE: "ticketing-api",
      AUTH_PUBLIC_KEY_PEM: "pem",
    });
    expect(out.DATABASE_URL).toBe("postgresql://real@localhost:5433/ai_db");
    expect(out.AUTH_ISSUER).toBe("https://identity.test");
    expect(out.AUTH_AUDIENCE).toBe("ticketing-api");
    expect(out.AUTH_JWKS_URI).toBeUndefined();
  });

  it("still reports a missing Gemini key", () => {
    let error: unknown;
    try {
      loadEnv(envSchema, withSmokeDefaults({ LLM_PROVIDER: "gemini" }), {
        fileVars: FILE_ENV_VARS,
      });
    } catch (e: unknown) {
      error = e;
    }
    expect(describeSmokeFailure(error)).toMatch(/^INVALID_ENV: .*GEMINI_API_KEY/);
  });
});
