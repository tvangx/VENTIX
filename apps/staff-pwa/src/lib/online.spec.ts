import "fake-indexeddb/auto";
import { beforeEach, expect, it, vi } from "vitest";
import { ApiError, type OnlineCheckIn } from "./api";
import { totp } from "./check-in";
import { applyRevocations, checkInLive } from "./online";
import type { TicketPackage } from "./ticket-package";
import { Vault } from "./vault";

// #187: soát trực tuyến (có mạng hỏi máy chủ, lỗi mạng thì soát bằng gói vé) và bỏ vé bị thu hồi.

vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  sendCheckIn: vi.fn(),
}));

const SECRET = new TextEncoder().encode("12345678901234567890");
const NOW = Date.now();

const PKG: TicketPackage = {
  device: {
    device_id: "device-1",
    package_id: "pkg-1",
    event_id: "event-1",
    gate_id: "gate-a",
    key: "",
  },
  issued_at: new Date(NOW - 60_000).toISOString(),
  expires_at: new Date(NOW + 3_600_000).toISOString(),
  clock_offset_ms: 0,
  tickets: [
    { ticket_id: "t-1", secret_version: 1, secret: btoa(String.fromCharCode(...SECRET)) },
    { ticket_id: "t-2", secret_version: 1, secret: btoa(String.fromCharCode(...SECRET)) },
    { ticket_id: "t-3", secret_version: 1, secret: btoa(String.fromCharCode(...SECRET)) },
  ],
};

async function qr(ticketId: string) {
  const token = await totp(SECRET, Date.now());
  return JSON.stringify({ version: 1, ticket_id: ticketId, secret_version: 1, token });
}

let vault: Vault;
beforeEach(async () => {
  vault = await Vault.create("135790");
});

const reply = (result: OnlineCheckIn["result"]) =>
  vi.fn().mockResolvedValue({
    scan_id: crypto.randomUUID(),
    ticket_id: "t-1",
    result,
    scanned_at: new Date(NOW).toISOString(),
  } satisfies OnlineCheckIn);

it("có mạng: máy chủ cho vào thì ghi lượt (đã có kết quả, không đồng bộ lại)", async () => {
  const send = reply("ACCEPTED");
  const result = await checkInLive(vault, PKG, await qr("t-1"), send);
  expect(result).toMatchObject({ status: "ACCEPTED", online: true });
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({ event_id: "event-1", gate_id: "gate-a" }),
    expect.any(String),
  );
  expect((await vault.findScan("t-1"))?.result).toBe("ACCEPTED");
});

it("có mạng: vé đã dùng ở cổng khác hoặc sai cổng thì từ chối", async () => {
  expect(await checkInLive(vault, PKG, await qr("t-1"), reply("DUPLICATE"))).toMatchObject({
    status: "USED",
    online: true,
  });
  expect(await checkInLive(vault, PKG, await qr("t-2"), reply("WRONG_GATE"))).toMatchObject({
    status: "INVALID",
    reason: expect.stringMatching(/không thuộc cổng này/),
  });
});

it("mất mạng hoặc máy chủ lỗi 5xx: soát ngoại tuyến bằng gói vé", async () => {
  const offline = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
  expect(await checkInLive(vault, PKG, await qr("t-2"), offline)).toMatchObject({
    status: "ACCEPTED",
    online: false,
  });
  const down = vi.fn().mockRejectedValue(new ApiError(503, "UNAVAILABLE"));
  expect(await checkInLive(vault, PKG, await qr("t-3"), down)).toMatchObject({
    status: "ACCEPTED",
    online: false,
  });
  // Vé đã soát ngoại tuyến thì lần sau (dù lỗi mạng) báo đã dùng.
  expect(await checkInLive(vault, PKG, await qr("t-2"), offline)).toMatchObject({
    status: "USED",
  });
});

it("máy chủ trả lời quá 3 giây: soát bằng gói vé và nhớ khóa để hỏi lại", async () => {
  const code = await qr("t-1");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const slow = vi.fn().mockReturnValue(new Promise(() => undefined));
    const result = checkInLive(vault, PKG, code, slow);
    await vi.advanceTimersByTimeAsync(3000);
    vi.useRealTimers();
    expect(await result).toMatchObject({ status: "ACCEPTED", online: false });
    expect((await vault.findScan("t-1"))?.online_key).toBe(slow.mock.calls[0]?.[1]);
  } finally {
    vi.useRealTimers();
  }
});

it("bị từ chối 4xx thì báo không hợp lệ, không soát ngoại tuyến", async () => {
  const rejected = vi.fn().mockRejectedValue(new ApiError(403, "FORBIDDEN"));
  expect(await checkInLive(vault, PKG, await qr("t-1"), rejected)).toMatchObject({
    status: "INVALID",
    online: true,
  });
  expect(await vault.findScan("t-1")).toBeNull();
});

it("bỏ vé bị thu hồi, không còn hiệu lực hoặc đã đổi mã khỏi gói", () => {
  const { pkg, removed } = applyRevocations(PKG, {
    revoked: ["t-1"],
    updates: [
      { ticket_id: "t-2", status: "ACTIVE", secret_version: 2, revoked: false },
      { ticket_id: "t-3", status: "ACTIVE", secret_version: 1, revoked: false },
    ],
  });
  expect(removed).toBe(2);
  expect(pkg.tickets.map((t) => t.ticket_id)).toEqual(["t-3"]);
});
