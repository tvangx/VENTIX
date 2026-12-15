import "fake-indexeddb/auto";
import { beforeEach, expect, it, vi } from "vitest";
import {
  fetchRevocations,
  handOverPickup,
  listGates,
  login,
  logout,
  lookupPickup,
  sendCheckIn,
  type Gate,
} from "../lib/api";
import { checkIn } from "../lib/check-in";
import { applyRevocations, checkInLive } from "../lib/online";
import { syncScans } from "../lib/sync";
import { downloadPackage } from "../lib/ticket-package";
import { Vault } from "../lib/vault";
import { DEMO_ACCOUNT, installMockBackend } from "./backend";
import { DEMO_PICKUPS, DEMO_TICKETS, demoPickupQr, demoQr } from "./demo-tickets";

// Backend giả phải nói đúng giao thức mà app dùng với ticket-service thật: chạy code thật của app qua nó.

const network = { onLine: true };
const storage = new Map<string, string>();
vi.stubGlobal("navigator", network);
vi.stubGlobal("localStorage", {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => void storage.set(key, value),
  removeItem: (key: string) => void storage.delete(key),
});
vi.stubGlobal("window", globalThis);
installMockBackend();

const find = (text: string) => {
  const ticket = DEMO_TICKETS.find((item) => item.label.includes(text));
  if (!ticket) throw new Error(`Thiếu vé mẫu "${text}"`);
  return demoQr(ticket);
};

let gate: Gate;
let vault: Vault;
beforeEach(async () => {
  network.onLine = true;
  await logout();
  await login(DEMO_ACCOUNT.email, DEMO_ACCOUNT.password);
  gate = (await listGates())[0] as Gate;
  vault = await Vault.create("246810");
});

it("sai mật khẩu hoặc đã đăng xuất thì bị từ chối", async () => {
  await expect(login(DEMO_ACCOUNT.email, "sai")).rejects.toMatchObject({ status: 401 });
  await logout();
  await expect(listGates()).rejects.toMatchObject({ status: 401 });
});

it("soát trực tuyến: đủ các kết quả của vé mẫu", async () => {
  const pkg = await downloadPackage(gate);
  const scan = async (text: string) => checkInLive(vault, pkg, await find(text));
  expect(await scan("Cổng A · vé 1")).toMatchObject({ status: "ACCEPTED", online: true });
  expect(await scan("Cổng A · vé 1")).toMatchObject({ status: "USED" });
  expect(await scan("đã vào ở máy khác")).toMatchObject({ status: "USED" });
  expect(await scan("Cổng B · vé 1")).toMatchObject({ reason: expect.stringMatching(/cổng này/) });
  expect(await scan("đã hoàn tiền")).toMatchObject({ status: "INVALID" });
  expect(await scan("mã cũ")).toMatchObject({ status: "INVALID" });
});

it("phát merch: xem các món rồi phát một lần, đơn không hợp lệ bị từ chối", async () => {
  const pickup = (text: string) => {
    const found = DEMO_PICKUPS.find((item) => item.label.includes(text));
    if (!found) throw new Error(`Thiếu đơn merch mẫu "${text}"`);
    return demoPickupQr(found);
  };
  const combo = pickup("combo");
  expect(await lookupPickup(combo)).toMatchObject({
    status: "PENDING",
    event_title: expect.any(String),
    items: [{ quantity: 1 }, { quantity: 2 }],
  });
  const key = crypto.randomUUID();
  expect(await handOverPickup(combo, key)).toMatchObject({ status: "PICKED_UP" });
  // Mất phản hồi rồi gửi lại cùng khóa thì vẫn thành công; lần phát khác thì không.
  expect(await handOverPickup(combo, key)).toMatchObject({ status: "PICKED_UP" });
  await expect(handOverPickup(combo, crypto.randomUUID())).rejects.toMatchObject({
    code: "ALREADY_PICKED_UP",
  });
  expect(await lookupPickup(pickup("Đã nhận"))).toMatchObject({ status: "PICKED_UP" });
  expect(await lookupPickup(pickup("hoàn tiền"))).toMatchObject({ status: "CANCELLED" });
  await expect(lookupPickup(pickup("không được phân công"))).rejects.toMatchObject({
    code: "EVENT_NOT_ASSIGNED",
  });
  await expect(lookupPickup("KHONGCO")).rejects.toMatchObject({ code: "PICKUP_NOT_FOUND" });
});

it("đưa QR merch ở cổng thì báo đúng lý do", async () => {
  const pkg = await downloadPackage(gate);
  expect(await checkIn(vault, pkg, "VENTIX-MERCH:C0MB0AVEX1")).toMatchObject({
    status: "INVALID",
    reason: expect.stringMatching(/QR nhận merch/),
  });
});

it("mất mạng: soát bằng gói vé, có mạng lại thì đồng bộ và báo vé vào hai lần", async () => {
  const downloaded = await downloadPackage(gate);
  const { pkg, removed } = applyRevocations(
    downloaded,
    await fetchRevocations(downloaded.device.device_id),
  );
  expect(removed).toBe(1);

  network.onLine = false;
  const live = await checkInLive(vault, pkg, await find("Cổng A · vé 1"));
  expect(live).toMatchObject({ status: "ACCEPTED", online: false });
  // Máy không có mạng nên chưa biết vé này đã vào bằng máy khác.
  expect(await checkIn(vault, pkg, await find("đã vào ở máy khác"))).toMatchObject({
    status: "ACCEPTED",
  });
  await expect(syncScans(vault)).rejects.toThrow();

  network.onLine = true;
  await syncScans(vault);
  const results = (await vault.listScans()).map((item) => item.result).sort();
  expect(results).toEqual(["ACCEPTED", "DUPLICATE"]);
});

it("máy chủ đã cho vào nhưng mất trả lời: đồng bộ không báo nhầm vé vào hai lần", async () => {
  const pkg = await downloadPackage(gate);
  const lostReply: typeof sendCheckIn = async (input, key) => {
    await sendCheckIn(input, key);
    throw new TypeError("Failed to fetch");
  };
  expect(await checkInLive(vault, pkg, await find("Cổng A · vé 1"), lostReply)).toMatchObject({
    status: "ACCEPTED",
    online: false,
  });

  // Chưa hỏi lại được thì giữ nguyên, không gửi lô.
  network.onLine = false;
  await expect(syncScans(vault)).rejects.toThrow();
  expect((await vault.listScans())[0]?.result).toBeUndefined();

  network.onLine = true;
  await syncScans(vault);
  expect((await vault.listScans())[0]?.result).toBe("ACCEPTED");
});

it("vé đã vào ở máy khác mà mất trả lời: đồng bộ vẫn báo vé vào hai lần", async () => {
  const pkg = await downloadPackage(gate);
  const lostRequest = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
  await checkInLive(vault, pkg, await find("đã vào ở máy khác"), lostRequest);
  await syncScans(vault);
  expect((await vault.listScans())[0]?.result).toBe("DUPLICATE");
});
