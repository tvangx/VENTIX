import { requestPackage, type Gate } from "./api";

export interface TicketPackage {
  package_id: string;
  issued_at: string;
  expires_at: string;
  /** Giờ server trừ giờ máy, để máy lệch giờ vẫn kiểm tra đúng mã và hạn dùng. */
  clock_offset_ms: number;
  tickets: { ticket_id: string; secret_version: number; secret: string }[];
}

export const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** Giờ hiện tại theo server. */
export const serverNow = (pkg: TicketPackage) => Date.now() + pkg.clock_offset_ms;

/** Tải và giải mã gói vé của cổng (ADR-0015). Khóa riêng chỉ nằm trong bộ nhớ và dùng một lần. */
export async function downloadPackage(gate: Gate): Promise<TicketPackage> {
  const keys = await crypto.subtle.generateKey(
    {
      name: "RSA-OAEP",
      hash: "SHA-256",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
    },
    false,
    ["encrypt", "decrypt", "wrapKey", "unwrapKey"],
  );
  const spki = new Uint8Array(await crypto.subtle.exportKey("spki", keys.publicKey));
  const pem = btoa(String.fromCharCode(...spki)).replace(/.{1,64}/g, "$&\n");
  const pkg = await requestPackage(
    gate.id,
    `-----BEGIN PUBLIC KEY-----\n${pem}-----END PUBLIC KEY-----\n`,
  );
  const clock_offset_ms = Date.parse(pkg.issued_at) - Date.now();
  const key = await crypto.subtle.unwrapKey(
    "raw",
    fromBase64(pkg.encrypted_key),
    keys.privateKey,
    "RSA-OAEP",
    "AES-GCM",
    false,
    ["decrypt"],
  );
  // Dựng AAD từ cổng đã chọn: gói của cổng hoặc sự kiện khác sẽ không giải mã được.
  const { package_id, issued_at, expires_at } = pkg;
  const aad = ["ticket-verification-v1", package_id, gate.event_id, gate.id, issued_at, expires_at];
  const plaintext = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: fromBase64(pkg.nonce),
      additionalData: new TextEncoder().encode(JSON.stringify(aad)),
    },
    key,
    fromBase64(pkg.ciphertext),
  );
  const { tickets } = JSON.parse(new TextDecoder().decode(plaintext)) as TicketPackage;
  return { package_id, issued_at, expires_at, clock_offset_ms, tickets };
}
