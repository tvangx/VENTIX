import type { Gate, ServerResult } from "./api";
import type { Device, TicketPackage } from "./ticket-package";

/** Cổng đang soát và gói vé của cổng đó. */
export interface Session {
  gate: Gate;
  pkg: TicketPackage | null;
}

/** Một lượt đã cho vào. `result` là kết quả của server, chưa có nghĩa là chưa đồng bộ. */
export interface Scan {
  scan_id: string;
  ticket_id: string;
  secret_version: number;
  token: string;
  scanned_at: string;
  device: Device;
  /** Khóa của lần hỏi máy chủ chưa có trả lời; máy chủ có thể đã ghi lượt này. */
  online_key?: string;
  result?: ServerResult;
}

interface Sealed {
  iv: Uint8Array<ArrayBuffer>;
  data: ArrayBuffer;
}

const DB_NAME = "ventix-staff";

function settle<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Chạy một thao tác và đợi ghi xong xuống đĩa. */
async function run<T>(
  store: "meta" | "scans",
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const open = indexedDB.open(DB_NAME, 2);
  open.onupgradeneeded = () => {
    // Dữ liệu bản 1 (V-401) không có khóa ký nên không đồng bộ được: bỏ và đăng nhập lại.
    for (const name of [...open.result.objectStoreNames]) open.result.deleteObjectStore(name);
    open.result.createObjectStore("meta");
    open.result.createObjectStore("scans");
  };
  const db = await settle(open);
  try {
    const tx = db.transaction(store, mode);
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    const [result] = await Promise.all([settle(action(tx.objectStore(store))), done]);
    return result;
  } finally {
    db.close();
  }
}

/**
 * Kho mã hóa trên máy (ADR-0007). Khóa AES dẫn xuất từ PIN và một khóa riêng của phiên. Cả hai khóa
 * đều không xuất ra được, nên sao chép IndexedDB sang máy khác không dò được PIN.
 */
export class Vault {
  private constructor(private readonly key: CryptoKey) {}

  static async exists(): Promise<boolean> {
    return (await run("meta", "readonly", (s) => s.count("session"))) > 0;
  }

  /** Tạo kho trống cho phiên đăng nhập mới. */
  static async create(pin: string): Promise<Vault> {
    await Vault.destroy();
    const device = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, [
      "sign",
    ]);
    await run("meta", "readwrite", (s) => s.put(device, "device"));
    const vault = await Vault.open(pin);
    await vault.save(null);
    return vault;
  }

  /** Mở kho bằng PIN; trả null khi PIN sai. */
  static async unlock(pin: string): Promise<{ vault: Vault; session: Session | null } | null> {
    const vault = await Vault.open(pin);
    const sealed = (await run("meta", "readonly", (s) => s.get("session"))) as Sealed;
    try {
      return { vault, session: await vault.unseal<Session | null>(sealed) };
    } catch {
      return null;
    }
  }

  static async destroy(): Promise<void> {
    await run("meta", "readwrite", (s) => s.clear());
    await run("scans", "readwrite", (s) => s.clear());
  }

  private static async open(pin: string): Promise<Vault> {
    const device = (await run("meta", "readonly", (s) => s.get("device"))) as CryptoKey;
    const secret = await crypto.subtle.sign("HMAC", device, new TextEncoder().encode(pin));
    const base = await crypto.subtle.importKey("raw", secret, "PBKDF2", false, ["deriveKey"]);
    const key = await crypto.subtle.deriveKey(
      {
        name: "PBKDF2",
        hash: "SHA-256",
        salt: new TextEncoder().encode(DB_NAME),
        iterations: 600_000,
      },
      base,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
    return new Vault(key);
  }

  async save(session: Session | null): Promise<void> {
    const sealed = await this.seal(session);
    await run("meta", "readwrite", (s) => s.put(sealed, "session"));
  }

  async listScans(): Promise<Scan[]> {
    const rows = (await run("scans", "readonly", (s) => s.getAll())) as Sealed[];
    return Promise.all(rows.map((row) => this.unseal<Scan>(row)));
  }

  async findScan(ticketId: string): Promise<Scan | null> {
    const sealed = (await run("scans", "readonly", (s) => s.get(ticketId))) as Sealed | undefined;
    return sealed ? this.unseal<Scan>(sealed) : null;
  }

  /** Ném lỗi nếu vé đã được ghi (ví dụ từ tab khác), nên một vé không vào hai lần. */
  async addScan(scan: Scan): Promise<void> {
    const sealed = await this.seal(scan);
    await run("scans", "readwrite", (s) => s.add(sealed, scan.ticket_id));
  }

  async updateScan(scan: Scan): Promise<void> {
    const sealed = await this.seal(scan);
    await run("scans", "readwrite", (s) => s.put(sealed, scan.ticket_id));
  }

  private async seal(value: unknown): Promise<Sealed> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plaintext = new TextEncoder().encode(JSON.stringify(value));
    const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, this.key, plaintext);
    return { iv, data };
  }

  private async unseal<T>({ iv, data }: Sealed): Promise<T> {
    const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, this.key, data);
    return JSON.parse(new TextDecoder().decode(plaintext)) as T;
  }
}
