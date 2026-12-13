import { sendScans, type ScanBatch } from "./api";
import { wasAcceptedOnline } from "./online";
import { fromBase64, toBase64 } from "./ticket-package";
import type { Scan, Vault } from "./vault";

const MAX_BATCH = 500;

/**
 * Gửi các lượt quét chưa đồng bộ và lưu kết quả của server. Gửi lại sau khi mất phản hồi vẫn an toàn
 * vì server nhận ra `scan_id` cũ. Một lô lỗi không chặn các lô còn lại.
 */
export async function syncScans(vault: Vault): Promise<void> {
  const byDevice = new Map<string, Scan[]>();
  let failure: unknown;
  for (const scan of await vault.listScans()) {
    if (scan.result) continue;
    try {
      if (await wasAcceptedOnline(scan)) {
        await vault.updateScan({ ...scan, result: "ACCEPTED" });
        continue;
      }
    } catch (error) {
      // Chưa biết máy chủ đã ghi hay chưa: giữ lại cho lần đồng bộ sau.
      failure = error;
      continue;
    }
    const { device_id } = scan.device;
    byDevice.set(device_id, [...(byDevice.get(device_id) ?? []), scan]);
  }

  for (const scans of byDevice.values()) {
    for (let start = 0; start < scans.length; start += MAX_BATCH) {
      const chunk = scans.slice(start, start + MAX_BATCH);
      try {
        const { batch } = await sendScans(await signBatch(chunk));
        const results = new Map(batch.items.map((item) => [item.source_scan_id, item.result]));
        for (const scan of chunk) {
          await vault.updateScan({ ...scan, result: results.get(scan.scan_id) });
        }
      } catch (error) {
        failure = error;
      }
    }
  }
  if (failure) throw failure;
}

/** Ký theo định dạng `ticket-offline-sync-v1` của ticket-service. */
async function signBatch(chunk: Scan[]): Promise<ScanBatch> {
  const { key: secret, ...device } = (chunk[0] as Scan).device;
  const batch_id = crypto.randomUUID();
  const scans = chunk.map(({ scan_id, ticket_id, secret_version, token, scanned_at }) => ({
    scan_id,
    ticket_id,
    secret_version,
    token,
    scanned_at,
  }));
  const payload = [
    "ticket-offline-sync-v1",
    batch_id,
    device.device_id,
    device.event_id,
    device.gate_id,
    device.package_id,
    scans.map((scan) => Object.values(scan)),
  ];
  const algorithm = { name: "HMAC", hash: "SHA-256" };
  const key = await crypto.subtle.importKey("raw", fromBase64(secret), algorithm, false, ["sign"]);
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(JSON.stringify(payload)),
  );
  return { batch_id, ...device, scans, signature: toBase64(signature) };
}
