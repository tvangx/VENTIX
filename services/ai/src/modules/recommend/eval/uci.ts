import type { EvalDataset, EvalInteraction, EvalItem } from "./types";

/** Cột bắt buộc của UCI Online Retail II (cả hai sheet 2009–2010 và 2010–2011). */
export const UCI_REQUIRED_COLUMNS = [
  "Invoice",
  "StockCode",
  "Description",
  "Quantity",
  "Customer ID",
] as const;

/** Ngưỡng lọc xác định để bước tính cặp O(n²) chạy được và bỏ khách bán buôn. */
export const UCI_FILTER = { minItemBuyers: 20, minUserItems: 5, maxUserItems: 200 } as const;

/** Tách một dòng CSV (RFC 4180, ngoặc kép với `""` là dấu nháy). */
export function parseCsvLine(line: string, delimiter: string): string[] {
  const fields: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delimiter) {
      fields.push(field);
      field = "";
    } else field += ch ?? "";
  }
  fields.push(field);
  return fields;
}

export interface UciPurchase {
  userId: string;
  itemId: string;
  description: string;
  /** Số hóa đơn: tăng dần theo thời gian, dùng làm khóa thứ tự (không phụ thuộc định dạng ngày). */
  invoice: number;
}

/**
 * Chuyển các hàng của bảng UCI (hàng đầu là header) thành lượt mua hợp lệ. Bỏ hóa đơn hủy (`C…`),
 * Quantity ≤ 0, thiếu Customer ID, mã không phải sản phẩm (mã sản phẩm bắt đầu bằng 5 chữ số; bỏ
 * POST, DOT, M, BANK CHARGES…). Sai header thì ném lỗi rõ ràng.
 */
export function parseUciRows(rows: string[][], source: string): UciPurchase[] {
  const columns = (rows[0] ?? []).map((c) => c.trim());
  const missing = UCI_REQUIRED_COLUMNS.filter((name) => !columns.includes(name));
  if (missing.length > 0) {
    throw new Error(
      `${source}: not a UCI Online Retail II sheet, missing column(s): ${missing.join(", ")}`,
    );
  }
  const col = (name: (typeof UCI_REQUIRED_COLUMNS)[number]): number => columns.indexOf(name);
  const out: UciPurchase[] = [];
  for (let n = 1; n < rows.length; n += 1) {
    const f = rows[n] ?? [];
    const invoiceRaw = (f[col("Invoice")] ?? "").trim();
    const stock = (f[col("StockCode")] ?? "").trim().toUpperCase();
    const quantity = Number((f[col("Quantity")] ?? "").trim());
    const customer = Number((f[col("Customer ID")] ?? "").trim().replace(",", "."));
    if (!/^\d+$/.test(invoiceRaw)) continue; // hóa đơn hủy "C…" hoặc điều chỉnh "A…"
    if (!/^\d{5}/.test(stock)) continue;
    if (!Number.isFinite(quantity) || quantity <= 0) continue;
    if (!Number.isFinite(customer) || customer <= 0) continue;
    out.push({
      userId: `c${Math.trunc(customer)}`,
      itemId: stock,
      description: (f[col("Description")] ?? "").trim(),
      invoice: Number(invoiceRaw),
    });
  }
  return out;
}

/** Đọc CSV đã đổi từ sheet Excel; tự nhận dấu phân cách `,` hoặc `;` (Excel theo locale). */
export function parseUciCsv(content: string, source: string): UciPurchase[] {
  const lines = content.replace(/^\uFEFF/, "").split(/\r?\n/);
  const header = lines[0] ?? "";
  const delimiter =
    (header.match(/;/g) ?? []).length > (header.match(/,/g) ?? []).length ? ";" : ",";
  return parseUciRows(
    lines.filter((line, i) => i === 0 || line).map((line) => parseCsvLine(line, delimiter)),
    source,
  );
}

/**
 * Dựng tập đánh giá từ giao dịch thật: bỏ trùng (khách, sản phẩm) giữ lần mua đầu; giữ sản phẩm có
 * ≥ `minItemBuyers` khách, rồi khách có `minUserItems`–`maxUserItems` sản phẩm (một lượt lọc, xác
 * định). Văn bản item = mô tả xuất hiện nhiều nhất của mã đó.
 */
export function buildUciDataset(
  purchases: UciPurchase[],
  filter: { minItemBuyers: number; minUserItems: number; maxUserItems: number } = UCI_FILTER,
): EvalDataset {
  const ordered = [...purchases].sort((a, b) => a.invoice - b.invoice);
  const firstSeen = new Map<string, UciPurchase>();
  const descriptions = new Map<string, Map<string, number>>();
  for (const purchase of ordered) {
    const key = `${purchase.userId}|${purchase.itemId}`;
    if (!firstSeen.has(key)) firstSeen.set(key, purchase);
    if (purchase.description) {
      const counts = descriptions.get(purchase.itemId) ?? new Map<string, number>();
      counts.set(purchase.description, (counts.get(purchase.description) ?? 0) + 1);
      descriptions.set(purchase.itemId, counts);
    }
  }
  const unique = [...firstSeen.values()];
  const buyers = new Map<string, number>();
  for (const { itemId } of unique) buyers.set(itemId, (buyers.get(itemId) ?? 0) + 1);
  const keptItems = unique.filter((p) => (buyers.get(p.itemId) ?? 0) >= filter.minItemBuyers);
  const perUser = new Map<string, number>();
  for (const { userId } of keptItems) perUser.set(userId, (perUser.get(userId) ?? 0) + 1);
  const kept = keptItems.filter((p) => {
    const n = perUser.get(p.userId) ?? 0;
    return n >= filter.minUserItems && n <= filter.maxUserItems;
  });

  const itemIds = [...new Set(kept.map((p) => p.itemId))].sort();
  const items: EvalItem[] = itemIds.map((id) => {
    const counts = [...(descriptions.get(id) ?? new Map<string, number>())];
    counts.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    return { id, text: counts[0]?.[0] ?? id };
  });
  const interactions: EvalInteraction[] = kept.map((p) => ({
    userId: p.userId,
    itemId: p.itemId,
    ts: p.invoice,
  }));
  return { name: "uci-online-retail-ii", synthetic: false, seed: null, items, interactions };
}
