import { randomBytes } from "node:crypto";

// Bảng chữ Crockford: bỏ I, L, O, U nên đọc và gõ tay không nhầm với 1, 0.
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const LENGTH = 10;
const QR_PREFIX = "VENTIX-MERCH:";

/** Mã ngẫu nhiên 50 bit; tra mã còn phải đúng ban tổ chức nên không dò được. */
export function newPickupCode(): string {
  return Array.from(randomBytes(LENGTH), (byte) => ALPHABET[byte % ALPHABET.length]).join("");
}

/** Nội dung QR có tiền tố riêng để máy soát vé nhận ra đây không phải QR vào cổng. */
export function pickupQr(code: string): string {
  return QR_PREFIX + code;
}

/** Nhận nội dung QR hoặc mã gõ tay (có thể có khoảng trắng, gạch nối); null khi không phải mã merch. */
export function parsePickupCode(text: string): string | null {
  const upper = text.trim().toUpperCase();
  const raw = upper.startsWith(QR_PREFIX) ? upper.slice(QR_PREFIX.length) : upper;
  const code = raw.replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  return code.length === LENGTH && [...code].every((char) => ALPHABET.includes(char)) ? code : null;
}
