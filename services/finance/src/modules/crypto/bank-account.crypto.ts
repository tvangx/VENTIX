import { Inject, Injectable } from "@nestjs/common";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { ProblemException } from "@ticketing/common";
import { ENV } from "../../app.tokens";
import { Env } from "../../config/env.schema";

export interface EncryptedBankValue {
  keyId: string;
  ciphertext: Buffer;
}

const ACCOUNT_NUMBER_RE = /^[A-Za-z0-9]{6,34}$/;

/**
 * T-406: Mã hóa số tài khoản ngân hàng bằng AES-256-GCM + AAD gắn ngữ cảnh và key_id.
 * Tương đồng thiết kế KycCrypto ở identity-service để hỗ trợ xoay khóa an toàn.
 */
@Injectable()
export class BankAccountCrypto {
  private readonly keys: Record<string, string>;
  private readonly activeKeyId?: string;

  constructor(@Inject(ENV) env: Env) {
    this.keys = env.FINANCE_BANK_ENCRYPTION_KEYS ?? {};
    this.activeKeyId = env.FINANCE_BANK_ACTIVE_KEY_ID;
  }

  isConfigured(): boolean {
    return Boolean(this.activeKeyId && Object.hasOwn(this.keys, this.activeKeyId));
  }

  normalizeAccountNumber(raw: string): string {
    const normalized = raw.replace(/[\s-]+/g, "").trim();
    if (!ACCOUNT_NUMBER_RE.test(normalized)) {
      throw new ProblemException(
        "INVALID_BANK_ACCOUNT_NUMBER",
        400,
        "Số tài khoản ngân hàng phải gồm 6–34 ký tự chữ hoặc số",
      );
    }
    return normalized;
  }

  maskAccountNumber(normalized: string): { last4: string; masked: string } {
    const last4 = normalized.slice(-4);
    const maskLength = Math.max(4, normalized.length - 4);
    return {
      last4,
      masked: `${"*".repeat(maskLength)}${last4}`,
    };
  }

  private resolveKey(keyId: string): Buffer {
    const encoded = Object.hasOwn(this.keys, keyId) ? this.keys[keyId] : undefined;
    if (!encoded) {
      throw new ProblemException(
        "BANK_ENCRYPTION_UNAVAILABLE",
        503,
        "Khóa mã hóa tài khoản ngân hàng chưa được cấu hình hoặc không tồn tại",
      );
    }
    const key = Buffer.from(encoded, "base64");
    if (key.length !== 32) {
      throw new ProblemException(
        "BANK_ENCRYPTION_UNAVAILABLE",
        503,
        "Khóa mã hóa tài khoản ngân hàng không hợp lệ",
      );
    }
    return key;
  }

  encrypt(context: readonly string[], plaintext: string): EncryptedBankValue {
    if (!this.activeKeyId) {
      throw new ProblemException(
        "BANK_ENCRYPTION_UNAVAILABLE",
        503,
        "Chưa cấu hình FINANCE_BANK_ENCRYPTION_KEYS và FINANCE_BANK_ACTIVE_KEY_ID",
      );
    }
    const keyId = this.activeKeyId;
    const key = this.resolveKey(keyId);
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, nonce);
    cipher.setAAD(Buffer.from(JSON.stringify(["finance-bank-v1", ...context, keyId])));
    const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    return {
      keyId,
      ciphertext: Buffer.concat([nonce, cipher.getAuthTag(), encrypted]),
    };
  }

  decrypt(context: readonly string[], keyId: string, ciphertext: Buffer): string {
    if (ciphertext.length < 29) {
      throw new ProblemException("BANK_CIPHERTEXT_INVALID", 500, "Dữ liệu mã hóa không hợp lệ");
    }
    const key = this.resolveKey(keyId);
    const decipher = createDecipheriv("aes-256-gcm", key, ciphertext.subarray(0, 12));
    decipher.setAAD(Buffer.from(JSON.stringify(["finance-bank-v1", ...context, keyId])));
    decipher.setAuthTag(ciphertext.subarray(12, 28));
    try {
      return Buffer.concat([decipher.update(ciphertext.subarray(28)), decipher.final()]).toString(
        "utf8",
      );
    } catch {
      throw new ProblemException(
        "BANK_CIPHERTEXT_INVALID",
        500,
        "Không thể giải mã số tài khoản ngân hàng",
      );
    }
  }
}
