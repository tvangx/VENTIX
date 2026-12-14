import { registerDevice, requestPackage, type Gate } from "./api";

/** Danh tính của máy đối với một gói vé; `key` ký các lượt quét khi đồng bộ. */
export interface Device {
  device_id: string;
  package_id: string;
  event_id: string;
  gate_id: string;
  key: string;
}

export interface TicketPackage {
  device: Device;
  issued_at: string;
  expires_at: string;
  /** Giờ server trừ giờ máy, để máy lệch giờ vẫn kiểm tra đúng mã và hạn dùng. */
  clock_offset_ms: number;
  tickets: { ticket_id: string; secret_version: number; secret: string }[];
}

export const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export const toBase64 = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes)));

/** Giờ hiện tại theo server. */
export const serverNow = (pkg: TicketPackage) => Date.now() + pkg.clock_offset_ms;

const REFRESH_MS = 5 * 60_000;

/** Bao lâu thì tải lại gói: 5 phút, hoặc nửa hạn dùng nếu gói ngắn hơn. */
export const refreshDelay = (pkg: TicketPackage) =>
  Math.min(REFRESH_MS, (Date.parse(pkg.expires_at) - Date.parse(pkg.issued_at)) / 2);

/** Thời gian còn soát được khi mất mạng, ví dụ "3 giờ 40 phút". */
export function formatMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} phút`;
  return rest === 0 ? `${hours} giờ` : `${hours} giờ ${rest} phút`;
}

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
  const spki = toBase64(await crypto.subtle.exportKey("spki", keys.publicKey));
  const lines = spki.replace(/.{1,64}/g, "$&\n");
  const pem = `-----BEGIN PUBLIC KEY-----\n${lines}-----END PUBLIC KEY-----\n`;
  const pkg = await requestPackage(gate.id, pem);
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

  const { device_id, encrypted_key, oaep_label } = await registerDevice(gate.id, package_id, pem);
  const signingKey = await crypto.subtle.decrypt(
    { name: "RSA-OAEP", label: fromBase64(oaep_label) },
    keys.privateKey,
    fromBase64(encrypted_key),
  );
  const device = {
    device_id,
    package_id,
    event_id: gate.event_id,
    gate_id: gate.id,
    key: toBase64(signingKey),
  };
  return { device, issued_at, expires_at, clock_offset_ms, tickets };
}
