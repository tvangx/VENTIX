import { randomBytes } from "node:crypto";
import { envSchema } from "../../config/env.schema";
import { BankAccountCrypto } from "./bank-account.crypto";

const key1 = randomBytes(32).toString("base64");
const key2 = randomBytes(32).toString("base64");

function makeCrypto(overrides: Record<string, unknown> = {}) {
  const env = envSchema.parse({
    NODE_ENV: "test",
    DATABASE_URL: "postgresql://finance_user:finance_dev@localhost:5432/finance_db",
    AUTH_ISSUER: "https://identity.test",
    AUTH_AUDIENCE: "ticketing-api",
    AUTH_JWKS_URI: "http://localhost:3001/.well-known/jwks.json",
    FINANCE_BANK_ENCRYPTION_KEYS: JSON.stringify({ k1: key1, k2: key2 }),
    FINANCE_BANK_ACTIVE_KEY_ID: "k1",
    ...overrides,
  });
  return new BankAccountCrypto(env);
}

describe("BankAccountCrypto (T-406 AES-256-GCM + key rotation)", () => {
  it("normalizes and masks bank account numbers without exposing full digits", () => {
    const crypto = makeCrypto();
    const normalized = crypto.normalizeAccountNumber(" 0123-4567 8901 ");
    expect(normalized).toBe("012345678901");
    expect(crypto.maskAccountNumber(normalized)).toEqual({
      last4: "8901",
      masked: "********8901",
    });
    expect(crypto.maskAccountNumber("123456")).toEqual({
      last4: "3456",
      masked: "****3456",
    });
    expect(() => crypto.normalizeAccountNumber("123")).toThrow();
    expect(() => crypto.normalizeAccountNumber("12345$6789")).toThrow();
  });

  it("encrypts with AES-256-GCM, uses random nonce, and supports key rotation", () => {
    const c1 = makeCrypto({ FINANCE_BANK_ACTIVE_KEY_ID: "k1" });
    const a = c1.encrypt(["organizer", "org-1", "default"], "012345678901");
    const b = c1.encrypt(["organizer", "org-1", "default"], "012345678901");
    expect(a.keyId).toBe("k1");
    expect(a.ciphertext.equals(b.ciphertext)).toBe(false);
    expect(a.ciphertext.toString("utf8")).not.toContain("012345678901");
    expect(c1.decrypt(["organizer", "org-1", "default"], a.keyId, a.ciphertext)).toBe(
      "012345678901",
    );

    // Rotate active key to k2 while still decrypting ciphertext encrypted by k1.
    const c2 = makeCrypto({ FINANCE_BANK_ACTIVE_KEY_ID: "k2" });
    expect(c2.decrypt(["organizer", "org-1", "default"], a.keyId, a.ciphertext)).toBe(
      "012345678901",
    );
    const rotated = c2.encrypt(["organizer", "org-1", "default"], "012345678901");
    expect(rotated.keyId).toBe("k2");
    expect(c2.decrypt(["organizer", "org-1", "default"], rotated.keyId, rotated.ciphertext)).toBe(
      "012345678901",
    );
  });

  it("rejects mismatched AAD context, tampered ciphertext, or missing encryption key", () => {
    const c = makeCrypto();
    const enc = c.encrypt(["organizer", "org-1", "default"], "999888777666");
    expect(() => c.decrypt(["organizer", "org-2", "default"], enc.keyId, enc.ciphertext)).toThrow();
    const tampered = Buffer.from(enc.ciphertext);
    tampered[tampered.length - 1] ^= 0xff;
    expect(() => c.decrypt(["organizer", "org-1", "default"], enc.keyId, tampered)).toThrow();

    const unconfigured = makeCrypto({
      FINANCE_BANK_ENCRYPTION_KEYS: undefined,
      FINANCE_BANK_ACTIVE_KEY_ID: undefined,
    });
    expect(unconfigured.isConfigured()).toBe(false);
    expect(() => unconfigured.encrypt(["platform", "p1"], "12345678")).toThrow();
  });
});
