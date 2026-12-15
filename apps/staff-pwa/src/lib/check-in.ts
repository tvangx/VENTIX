import { isPickupQr } from "@/lib/merch/pickups";
import { fromBase64, serverNow, type TicketPackage } from "./ticket-package";
import type { Vault } from "./vault";

export type CheckInResult =
  | { status: "ACCEPTED" | "USED"; at: string }
  | { status: "INVALID" | "UNVERIFIED"; reason: string };

interface TicketQr {
  ticket_id: string;
  secret_version: number;
  token: string;
}

const STEP_MS = 30_000;

/** Mã TOTP 6 số (RFC 6238, SHA-1, bước 30 giây). */
export async function totp(secret: Uint8Array<ArrayBuffer>, timeMs: number): Promise<string> {
  const key = await crypto.subtle.importKey("raw", secret, { name: "HMAC", hash: "SHA-1" }, false, [
    "sign",
  ]);
  const counter = new DataView(new ArrayBuffer(8));
  counter.setBigUint64(0, BigInt(Math.floor(timeMs / STEP_MS)));
  const digest = new DataView(await crypto.subtle.sign("HMAC", key, counter));
  const code = digest.getUint32(digest.getUint8(19) & 15) & 0x7fffffff;
  return String(code % 1_000_000).padStart(6, "0");
}

function parseQr(text: string): TicketQr | null {
  try {
    const qr = JSON.parse(text) as (TicketQr & { version: number }) | null;
    return qr?.version === 1 && typeof qr.ticket_id === "string" ? qr : null;
  } catch {
    return null;
  }
}

/** Soát một mã QR ngay trên máy, không cần mạng. Chỉ trả ACCEPTED sau khi đã ghi lượt vào. */
export async function checkIn(
  vault: Vault,
  pkg: TicketPackage,
  text: string,
  onlineKey?: string,
): Promise<CheckInResult> {
  const now = serverNow(pkg);
  if (now >= Date.parse(pkg.expires_at)) {
    return { status: "INVALID", reason: "Gói vé đã hết hạn. Kết nối mạng để tải lại." };
  }
  const qr = parseQr(text);
  if (!qr) {
    const reason = isPickupQr(text)
      ? 'Đây là QR nhận merch, dùng ở quầy merch. Nhờ khách mở QR vé trong "Vé của tôi".'
      : "Đây không phải mã vé VENTIX.";
    return { status: "INVALID", reason };
  }

  const used = await vault.findScan(qr.ticket_id);
  if (used) return { status: "USED", at: used.scanned_at };

  const ticket = pkg.tickets.find((item) => item.ticket_id === qr.ticket_id);
  // Máy không có mã bí mật hiện hành của vé nên không kết luận được: có thể vé vừa mua hoặc vừa sang
  // tên, cũng có thể vé thuộc cổng khác, đã dùng hoặc đã hoàn tiền. Không cho vào, chuyển quầy hỗ trợ.
  if (!ticket || qr.secret_version > ticket.secret_version) {
    return {
      status: "UNVERIFIED",
      reason: "Máy đang soát ngoại tuyến và chưa có dữ liệu của vé này. Mời khách tới quầy hỗ trợ.",
    };
  }
  const secret = fromBase64(ticket.secret);
  const codes = await Promise.all([-STEP_MS, 0, STEP_MS].map((step) => totp(secret, now + step)));
  if (ticket.secret_version !== qr.secret_version || !codes.includes(qr.token)) {
    return {
      status: "INVALID",
      reason: 'Mã đã hết hạn. Nhờ khách mở lại "Vé của tôi" để lấy mã mới.',
    };
  }

  const scanned_at = new Date(now).toISOString();
  await vault.addScan({
    scan_id: crypto.randomUUID(),
    ticket_id: ticket.ticket_id,
    secret_version: ticket.secret_version,
    token: qr.token,
    scanned_at,
    device: pkg.device,
    ...(onlineKey && { online_key: onlineKey }),
  });
  return { status: "ACCEPTED", at: scanned_at };
}
