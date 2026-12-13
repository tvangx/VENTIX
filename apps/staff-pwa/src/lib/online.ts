import { ApiError, sendCheckIn, type OnlineCheckIn, type TicketUpdate } from "./api";
import { checkIn, type CheckInResult } from "./check-in";
import type { TicketPackage } from "./ticket-package";
import type { Scan, Vault } from "./vault";

// Có mạng thì luôn hỏi máy chủ để chặn vé vừa dùng ở cổng khác hoặc vừa bị thu hồi (#187); mất mạng,
// máy chủ lỗi 5xx hoặc trả lời quá chậm thì soát bằng gói vé trên máy.

/** Chờ máy chủ tối đa chừng này để khách không kẹt ở cổng khi mạng chậm. */
const REPLY_TIMEOUT_MS = 3000;

/** Không hủy request: máy chủ vẫn có thể ghi lượt, và hủy giữa lúc đổi token sẽ mất phiên. */
async function withTimeout<T>(reply: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Máy chủ trả lời quá chậm")), REPLY_TIMEOUT_MS);
  });
  try {
    return await Promise.race([reply, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

const REASONS: Record<Exclude<OnlineCheckIn["result"], "ACCEPTED" | "DUPLICATE">, string> = {
  WRONG_EVENT: "Vé của sự kiện khác.",
  WRONG_GATE: "Vé không thuộc cổng này. Hướng dẫn khách sang đúng cổng.",
  INVALID: 'Mã không hợp lệ hoặc vé không còn hiệu lực. Nhờ khách mở lại "Vé của tôi".',
};

function parseQr(text: string) {
  try {
    const qr = JSON.parse(text) as {
      version?: number;
      ticket_id?: string;
      secret_version?: number;
      token?: string;
    } | null;
    if (qr?.version !== 1 || typeof qr.ticket_id !== "string") return null;
    if (typeof qr.secret_version !== "number" || typeof qr.token !== "string") return null;
    return {
      version: 1 as const,
      ticket_id: qr.ticket_id,
      secret_version: qr.secret_version,
      token: qr.token,
    };
  } catch {
    return null;
  }
}

/** Lỗi mạng hoặc máy chủ (không phải từ chối 4xx): nên soát ngoại tuyến thay vì báo lỗi. */
function shouldFallBack(error: unknown): boolean {
  return !(error instanceof ApiError) || error.status >= 500 || error.status === 429;
}

export type LiveResult = CheckInResult & { online: boolean };

export async function checkInLive(
  vault: Vault,
  pkg: TicketPackage,
  text: string,
  send: typeof sendCheckIn = sendCheckIn,
): Promise<LiveResult> {
  const qr = parseQr(text);
  if (!qr) return { status: "INVALID", reason: "Đây không phải mã vé VENTIX.", online: true };
  const { event_id, gate_id } = pkg.device;
  const key = crypto.randomUUID();
  let response: OnlineCheckIn;
  try {
    response = await withTimeout(send({ event_id, gate_id, qr }, key));
  } catch (error) {
    if (shouldFallBack(error)) return { ...(await checkIn(vault, pkg, text, key)), online: false };
    return { status: "INVALID", reason: REASONS.INVALID, online: true };
  }
  if (response.result === "ACCEPTED") {
    // Ghi lại trên máy (đánh dấu đã có kết quả) để mất mạng sau đó vẫn chặn được vé vào lần hai.
    await vault
      .addScan({
        scan_id: response.scan_id,
        ticket_id: qr.ticket_id,
        secret_version: qr.secret_version,
        token: qr.token,
        scanned_at: response.scanned_at,
        device: pkg.device,
        result: "ACCEPTED",
      })
      .catch(() => undefined);
    return { status: "ACCEPTED", at: response.scanned_at, online: true };
  }
  if (response.result === "DUPLICATE") {
    return { status: "USED", at: response.scanned_at, online: true };
  }
  return { status: "INVALID", reason: REASONS[response.result], online: true };
}

/**
 * Hỏi lại lượt đã gửi mà chưa nhận được trả lời. Trả true khi chính lượt đó đã được máy chủ cho vào:
 * đồng bộ thêm lần nữa sẽ bị báo nhầm là một vé vào hai lần.
 */
export async function wasAcceptedOnline(scan: Scan): Promise<boolean> {
  if (!scan.online_key) return false;
  const { ticket_id, secret_version, token, device } = scan;
  const qr = { version: 1 as const, ticket_id, secret_version, token };
  const input = { event_id: device.event_id, gate_id: device.gate_id, qr };
  try {
    return (await sendCheckIn(input, scan.online_key)).result === "ACCEPTED";
  } catch (error) {
    if (shouldFallBack(error) || (error as ApiError).status === 401) throw error;
    return false;
  }
}

/**
 * Bỏ khỏi gói vé những vé đã bị thu hồi, không còn hiệu lực hoặc đã đổi mã (máy không có mã mới,
 * nên vé đó phải soát trực tuyến hoặc chờ tải gói mới).
 */
export function applyRevocations(
  pkg: TicketPackage,
  change: { revoked: readonly string[]; updates: readonly TicketUpdate[] },
): { pkg: TicketPackage; removed: number } {
  const drop = new Set(change.revoked);
  const local = new Map(pkg.tickets.map((ticket) => [ticket.ticket_id, ticket]));
  for (const update of change.updates) {
    const ticket = local.get(update.ticket_id);
    if (!ticket) continue;
    if (
      update.revoked ||
      update.status !== "ACTIVE" ||
      update.secret_version !== ticket.secret_version
    ) {
      drop.add(update.ticket_id);
    }
  }
  const tickets = pkg.tickets.filter((ticket) => !drop.has(ticket.ticket_id));
  return { pkg: { ...pkg, tickets }, removed: pkg.tickets.length - tickets.length };
}
