import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  registerDevice,
  requestPackage,
  sendScans,
  type Gate,
  type ServerResult,
  type VerificationPackage,
} from "./api";
import { checkIn, totp } from "./check-in";
import {
  downloadPackage,
  formatMinutes,
  fromBase64,
  refreshDelay,
  type TicketPackage,
} from "./ticket-package";
import { syncScans } from "./sync";
import { Vault } from "./vault";

vi.mock("./api", () => ({ registerDevice: vi.fn(), requestPackage: vi.fn(), sendScans: vi.fn() }));

const NOW = Date.parse("2026-12-03T12:00:10.000Z");
const PIN = "246810";
const GATE: Gate = { id: "gate-b", name: "Cổng B", event_id: "event-1", event_title: "Sóng Âm" };
const SECRET = new TextEncoder().encode("12345678901234567890");
const base64 = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)));

function importPem(pem: string) {
  const spki = fromBase64(pem.replace(/-----[^-]+-----|\s/g, ""));
  const rsa = { name: "RSA-OAEP", hash: "SHA-256" };
  return crypto.subtle.importKey("spki", spki, rsa, false, ["encrypt"]);
}

/** Đăng ký máy như ticket-service; khóa ký là SECRET. */
async function sealDevice(gate_id: string, package_id: string, pem: string) {
  const label = new TextEncoder().encode("label");
  const key = await importPem(pem);
  return {
    device_id: "device-1",
    package_id,
    event_id: GATE.event_id,
    gate_id,
    server_time: "",
    issued_at: "",
    expires_at: "",
    algorithm: "HMAC-SHA256" as const,
    encrypted_key: base64(await crypto.subtle.encrypt({ name: "RSA-OAEP", label }, key, SECRET)),
    oaep_label: base64(label),
  };
}

/** Mã hóa gói vé như ticket-service (services/ticket/src/modules/gates/package-crypto.ts). */
async function sealPackage(gateId: string, pem: string): Promise<VerificationPackage> {
  const publicKey = await importPem(pem);
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const meta = {
    package_id: "package-1",
    event_id: GATE.event_id,
    gate_id: gateId,
    issued_at: new Date(NOW).toISOString(),
    expires_at: new Date(NOW + 600_000).toISOString(),
  };
  const aad = new TextEncoder().encode(
    JSON.stringify(["ticket-verification-v1", ...Object.values(meta)]),
  );
  const tickets = [
    { ticket_id: "ticket-1", status: "ACTIVE", secret_version: 2, secret: base64(SECRET) },
  ];
  const plaintext = new TextEncoder().encode(JSON.stringify({ ...meta, tickets }));
  return {
    ...meta,
    format: "ticket-verification-v1",
    algorithm: "RSA-OAEP-256+A256GCM",
    encrypted_key: base64(await crypto.subtle.encrypt("RSA-OAEP", publicKey, raw)),
    nonce: base64(iv),
    aad: base64(aad),
    ciphertext: base64(
      await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad }, key, plaintext),
    ),
  };
}

const qr = (token: string, secret_version = 2, ticket_id = "ticket-1") =>
  JSON.stringify({ version: 1, ticket_id, secret_version, token });

let vault: Vault;
let pkg: TicketPackage;

beforeEach(async () => {
  // Máy chạy nhanh hơn server 1 giờ.
  vi.useFakeTimers({ toFake: ["Date"], now: NOW + 3_600_000 });
  vi.mocked(requestPackage).mockImplementation(sealPackage);
  vi.mocked(registerDevice).mockImplementation(sealDevice);
  vault = await Vault.create(PIN);
  pkg = await downloadPackage(GATE);
});
afterEach(() => vi.useRealTimers());

it("matches the RFC 6238 test vectors", async () => {
  expect(await totp(SECRET, 59_000)).toBe("287082");
  expect(await totp(SECRET, 1_111_111_109_000)).toBe("081804");
});

it("checks tickets offline after a restart and admits each one once", async () => {
  await vault.save({ gate: GATE, pkg });
  expect(await Vault.unlock("000000")).toBeNull();
  const opened = await Vault.unlock(PIN);
  expect(opened?.session).toEqual({ gate: GATE, pkg });

  const code = qr(await totp(SECRET, NOW - 30_000));
  const at = new Date(NOW).toISOString();
  expect(await checkIn(vault, pkg, code)).toEqual({ status: "ACCEPTED", at });
  expect(await checkIn(opened!.vault, pkg, code)).toEqual({ status: "USED", at });
  expect(await vault.listScans()).toHaveLength(1);
});

it.each([
  ["an old code", async () => qr(await totp(SECRET, NOW - 90_000))],
  ["a code from before a resale", async () => qr(await totp(SECRET, NOW), 1)],
  ["another QR code", async () => "https://example.com"],
])("rejects %s", async (_name, code) => {
  expect(await checkIn(vault, pkg, await code())).toMatchObject({ status: "INVALID" });
  expect(await vault.listScans()).toEqual([]);
});

it.each([
  ["a ticket outside the package", 2, "ticket-9"],
  ["a ticket resold after the download", 3, "ticket-1"],
])("sends %s to the help desk without admitting it", async (_name, version, id) => {
  const code = qr(await totp(SECRET, NOW), version, id);
  expect(await checkIn(vault, pkg, code)).toMatchObject({ status: "UNVERIFIED" });
  expect(await vault.listScans()).toEqual([]);
});

it("refreshes every 5 minutes, or at half life for shorter packages", () => {
  const lasting = (ms: number) => ({ ...pkg, expires_at: new Date(NOW + ms).toISOString() });
  expect(refreshDelay(lasting(4 * 3_600_000))).toBe(300_000);
  expect(refreshDelay(lasting(60_000))).toBe(30_000);
});

it("formats the remaining offline time", () => {
  expect([45, 240, 220].map(formatMinutes)).toEqual(["45 phút", "4 giờ", "3 giờ 40 phút"]);
});

it("rejects every ticket once the package has expired", async () => {
  vi.setSystemTime(Date.now() + 600_000);
  const code = qr(await totp(SECRET, NOW + 600_000));
  expect(await checkIn(vault, pkg, code)).toMatchObject({ status: "INVALID" });
});

it("cannot open a package issued for another gate", async () => {
  vi.mocked(requestPackage).mockImplementation((_gate, pem) => sealPackage("gate-a", pem));
  await expect(downloadPackage(GATE)).rejects.toThrow();
});

it("keeps scans until the server answers, then stores its verdict", async () => {
  await checkIn(vault, pkg, qr(await totp(SECRET, NOW)));
  vi.mocked(sendScans).mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await expect(syncScans(vault)).rejects.toThrow("Failed to fetch");
  expect((await vault.listScans())[0]?.result).toBeUndefined();

  vi.mocked(sendScans).mockImplementation(async ({ batch_id, device_id, scans }) => ({
    batch: {
      batch_id,
      device_id,
      record_count: 1,
      conflict_count: 1,
      received_at: "",
      items: scans.map((scan) => ({
        ...scan,
        source_scan_id: scan.scan_id,
        result: "DUPLICATE" as ServerResult,
      })),
    },
    revocations: { revoked_ticket_ids: [], ticket_updates: [], next_cursor: null },
  }));
  await syncScans(vault);
  expect((await vault.listScans())[0]?.result).toBe("DUPLICATE");

  vi.mocked(sendScans).mockClear();
  await syncScans(vault);
  expect(sendScans).not.toHaveBeenCalled();
});
