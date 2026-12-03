import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { requestPackage, type Gate, type VerificationPackage } from "./api";
import { checkIn, totp } from "./check-in";
import { downloadPackage, fromBase64, type TicketPackage } from "./ticket-package";
import { Vault } from "./vault";

vi.mock("./api", () => ({ requestPackage: vi.fn() }));

const NOW = Date.parse("2026-12-03T12:00:10.000Z");
const PIN = "246810";
const GATE: Gate = { id: "gate-b", name: "Cổng B", event_id: "event-1", event_title: "Sóng Âm" };
const SECRET = new TextEncoder().encode("12345678901234567890");
const base64 = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)));

/** Mã hóa gói vé như ticket-service (services/ticket/src/modules/gates/package-crypto.ts). */
async function sealPackage(gateId: string, pem: string): Promise<VerificationPackage> {
  const spki = fromBase64(pem.replace(/-----[^-]+-----|\s/g, ""));
  const rsa = { name: "RSA-OAEP", hash: "SHA-256" };
  const publicKey = await crypto.subtle.importKey("spki", spki, rsa, false, ["encrypt"]);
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
  expect(await vault.countScans()).toBe(1);
});

it.each([
  ["an old code", async () => qr(await totp(SECRET, NOW - 90_000))],
  ["a code from before a resale", async () => qr(await totp(SECRET, NOW), 1)],
  ["a ticket outside the package", async () => qr(await totp(SECRET, NOW), 2, "ticket-9")],
  ["another QR code", async () => "https://example.com"],
])("rejects %s", async (_name, code) => {
  expect(await checkIn(vault, pkg, await code())).toMatchObject({ status: "INVALID" });
  expect(await vault.countScans()).toBe(0);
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
