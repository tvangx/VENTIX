import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadEnv } from "@ticketing/common";
import { FILE_ENV_VARS, envSchema } from "./env.schema";

const base = {
  DATABASE_URL: "postgresql://ai_user:ai_dev@localhost:5433/ai_db",
  AUTH_ISSUER: "https://identity.test",
  AUTH_AUDIENCE: "ticketing-api",
  AUTH_JWKS_URI: "http://localhost:3001/.well-known/jwks.json",
  PORT: "3099",
};

describe("envSchema (ai)", () => {
  it("defaults to the mock provider, AI enabled, 768-d embeddings", () => {
    const env = loadEnv(envSchema, base);
    expect(env.LLM_PROVIDER).toBe("mock");
    expect(env.AI_ENABLED).toBe(true);
    expect(env.EMBEDDING_DIM).toBe(768);
    expect(env.LLM_MODEL).toBe("gemini-3.5-flash-lite");
    expect(env.EMBEDDING_MODEL).toBe("gemini-embedding-2");
    expect(env.GEMINI_API_KEY).toBeUndefined();
  });

  it("parses AI_ENABLED=false", () => {
    expect(loadEnv(envSchema, { ...base, AI_ENABLED: "false" }).AI_ENABLED).toBe(false);
  });

  it("rejects an embedding dimension other than 768 (column is vector(768))", () => {
    expect(() => loadEnv(envSchema, { ...base, EMBEDDING_DIM: "1536" })).toThrow(/EMBEDDING_DIM/);
  });

  it("requires a key when LLM_PROVIDER=gemini, treating a blank key as missing", () => {
    expect(() => loadEnv(envSchema, { ...base, LLM_PROVIDER: "gemini" })).toThrow(/GEMINI_API_KEY/);
    expect(() =>
      loadEnv(envSchema, { ...base, LLM_PROVIDER: "gemini", GEMINI_API_KEY: "" }),
    ).toThrow(/GEMINI_API_KEY/);
  });

  it("reads the key from GEMINI_API_KEY_FILE without echoing it in errors", () => {
    const dir = mkdtempSync(join(tmpdir(), "ai-env-"));
    const path = join(dir, "gemini.key");
    writeFileSync(path, "fake-key-for-test\n");
    const env = loadEnv(
      envSchema,
      { ...base, LLM_PROVIDER: "gemini", GEMINI_API_KEY_FILE: path },
      { fileVars: FILE_ENV_VARS },
    );
    expect(env.GEMINI_API_KEY).toBe("fake-key-for-test");

    try {
      loadEnv(
        envSchema,
        { ...base, PORT: "nope", GEMINI_API_KEY_FILE: path },
        { fileVars: FILE_ENV_VARS },
      );
      throw new Error("expected failure");
    } catch (e) {
      expect((e as Error).message).toMatch(/PORT/);
      expect((e as Error).message).not.toContain("fake-key-for-test");
    }
  });

  it("forbids a real provider under NODE_ENV=test", () => {
    expect(() =>
      loadEnv(envSchema, {
        ...base,
        NODE_ENV: "test",
        LLM_PROVIDER: "gemini",
        GEMINI_API_KEY: "k",
      }),
    ).toThrow(/LLM_PROVIDER/);
  });

  it("fails fast when DATABASE_URL is missing", () => {
    expect(() => loadEnv(envSchema, { ...base, DATABASE_URL: undefined })).toThrow(/DATABASE_URL/);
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
