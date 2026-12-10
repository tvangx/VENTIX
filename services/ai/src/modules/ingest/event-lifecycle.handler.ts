import { randomUUID } from "node:crypto";
import type { ParsedMessage, SqlExecutor } from "@ticketing/outbox-inbox";
import type { CatalogClient, CatalogEvent, CatalogProduct } from "./catalog-client";
import { eventContent, isSynthetic, maskText, productContent } from "./item-content";

export type IngestResult = "upserted" | "stale" | "hidden" | "ignored";

/** Thời điểm đợt bán cuối cùng kết thúc (ISO), `null` khi catalog không trả đợt bán nào. */
export function lastSaleEnd(event: CatalogEvent): string | null {
  const ends = (event.sale_phases ?? [])
    .map((phase) => Date.parse(phase.ends_at))
    .filter((ms) => Number.isFinite(ms));
  return ends.length ? new Date(Math.max(...ends)).toISOString() : null;
}

/**
 * Upsert item EVENT. Chặn ghi đè bởi bản cũ (`source_version`, CONVENTIONS mục 6) và không bao giờ
 * bỏ ẩn sự kiện đã hủy (`metadata.cancelled`). Nội dung đổi thì xóa embedding để AI-03 tính lại.
 * Trả `true` khi dòng được ghi.
 */
async function upsertEventItem(
  exec: SqlExecutor,
  event: CatalogEvent,
  products: CatalogProduct[],
  sourceVersion: number,
): Promise<boolean> {
  const prices = event.ticket_classes.map((ticketClass) => ticketClass.price_vnd);
  const metadata = {
    venue_name: event.venue.name,
    end_at: event.end_at,
    min_price_vnd: prices.length ? Math.min(...prices) : null,
    sale_ends_at: lastSaleEnd(event),
  };
  const rows = await exec.query<{ id: string }>(
    `INSERT INTO items (id, item_type, ref_id, title, content, status, starts_at, metadata,
                        source_version, synthetic, source)
     VALUES ($1::uuid, 'EVENT', $2::uuid, $3, $4, 'ACTIVE', $5::timestamptz, $6::jsonb, $7, $8, 'catalog')
     ON CONFLICT (item_type, ref_id) DO UPDATE SET
       title = EXCLUDED.title,
       content = EXCLUDED.content,
       starts_at = EXCLUDED.starts_at,
       metadata = items.metadata || EXCLUDED.metadata,
       source_version = EXCLUDED.source_version,
       synthetic = EXCLUDED.synthetic,
       embedding = CASE WHEN items.content IS DISTINCT FROM EXCLUDED.content OR items.title IS DISTINCT FROM EXCLUDED.title
                        THEN NULL ELSE items.embedding END,
       embedding_model = CASE WHEN items.content IS DISTINCT FROM EXCLUDED.content OR items.title IS DISTINCT FROM EXCLUDED.title
                        THEN NULL ELSE items.embedding_model END,
       status = 'ACTIVE',
       updated_at = now(),
       version = items.version + 1
     WHERE items.source_version <= EXCLUDED.source_version
       AND NOT (items.metadata ? 'cancelled')
     RETURNING id`,
    [
      randomUUID(),
      event.id,
      maskText(event.title),
      eventContent(event, products),
      event.start_at,
      JSON.stringify(metadata),
      sourceVersion,
      isSynthetic(event.description),
    ],
  );
  return rows.length > 0;
}

/** Upsert item MERCH theo product; product không còn trong catalog thì ẩn. */
async function syncProducts(
  exec: SqlExecutor,
  event: CatalogEvent,
  products: CatalogProduct[],
  sourceVersion: number,
): Promise<void> {
  const synthetic = isSynthetic(event.description);
  for (const product of products) {
    const metadata = {
      event_id: event.id,
      sku_ids: product.skus.map((sku) => sku.id),
      available: product.skus.reduce((sum, sku) => sum + Math.max(sku.available, 0), 0),
    };
    await exec.query(
      `INSERT INTO items (id, item_type, ref_id, title, content, status, metadata, source_version, synthetic, source)
       VALUES ($1::uuid, 'MERCH', $2::uuid, $3, $4, 'ACTIVE', $5::jsonb, $6, $7, 'catalog')
       ON CONFLICT (item_type, ref_id) DO UPDATE SET
         title = EXCLUDED.title,
         content = EXCLUDED.content,
         metadata = items.metadata || EXCLUDED.metadata,
         source_version = EXCLUDED.source_version,
         synthetic = EXCLUDED.synthetic,
         embedding = CASE WHEN items.content IS DISTINCT FROM EXCLUDED.content OR items.title IS DISTINCT FROM EXCLUDED.title
                          THEN NULL ELSE items.embedding END,
         embedding_model = CASE WHEN items.content IS DISTINCT FROM EXCLUDED.content OR items.title IS DISTINCT FROM EXCLUDED.title
                          THEN NULL ELSE items.embedding_model END,
         status = 'ACTIVE',
         updated_at = now(),
         version = items.version + 1
       WHERE items.source_version <= EXCLUDED.source_version
         AND NOT (items.metadata ? 'cancelled')
       RETURNING id`,
      [
        randomUUID(),
        product.id,
        maskText(product.name),
        productContent(product, event),
        JSON.stringify(metadata),
        sourceVersion,
        synthetic,
      ],
    );
  }
  await exec.query(
    `UPDATE items SET status = 'HIDDEN', updated_at = now(), version = version + 1
     WHERE item_type = 'MERCH' AND metadata->>'event_id' = $1 AND status = 'ACTIVE'
       AND NOT (ref_id = ANY($2::uuid[]))
     RETURNING id`,
    [event.id, products.map((product) => product.id)],
  );
}

/**
 * Khóa theo sự kiện, giữ tới hết transaction. Mọi đường ghi item của một sự kiện (ingest, tự nạp khi có
 * đơn, hủy) đều lấy khóa này trước, nên chạy nối tiếp nhau: lệnh ẩn luôn thấy dòng mà transaction
 * ingest song song vừa commit (READ COMMITTED không thấy dòng chưa commit).
 */
async function lockEvent(exec: SqlExecutor, eventId: string): Promise<void> {
  await exec.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0)) AS locked", [
    `ai-ingest:${eventId}`,
  ]);
}

/** Ẩn sự kiện và merch của nó. `cancelled=true` là trạng thái cuối: upsert về sau không bỏ ẩn. */
export async function hideEvent(
  exec: SqlExecutor,
  eventId: string,
  options: { cancelled: boolean },
): Promise<void> {
  await lockEvent(exec, eventId);
  const flag = JSON.stringify(options.cancelled ? { cancelled: true } : {});
  await exec.query(
    `UPDATE items SET status = 'HIDDEN', metadata = metadata || $2::jsonb,
            updated_at = now(), version = version + 1
     WHERE item_type = 'MERCH' AND metadata->>'event_id' = $1::text
     RETURNING id`,
    [eventId, flag],
  );
  if (options.cancelled) {
    // Một upsert: hủy đến trước khi item tồn tại thì tạo dòng ẩn làm "bia mộ",
    // để EventApproved/đơn đến muộn không làm hiện lại.
    await exec.query(
      `INSERT INTO items (id, item_type, ref_id, title, content, status, metadata, source)
       VALUES ($1::uuid, 'EVENT', $2::uuid, '', '', 'HIDDEN', $3::jsonb, 'catalog')
       ON CONFLICT (item_type, ref_id) DO UPDATE SET
         status = 'HIDDEN', metadata = items.metadata || EXCLUDED.metadata,
         updated_at = now(), version = items.version + 1
       RETURNING id`,
      [randomUUID(), eventId, flag],
    );
  } else {
    await exec.query(
      `UPDATE items SET status = 'HIDDEN', updated_at = now(), version = version + 1
       WHERE item_type = 'EVENT' AND ref_id = $1::uuid
       RETURNING id`,
      [eventId],
    );
  }
}

/**
 * Lấy nội dung sự kiện qua REST rồi upsert event + merch. Catalog 404 (không còn công khai) thì ẩn.
 * Lỗi tạm thời của catalog được ném ra để Inbox thử lại.
 */
export async function ingestEvent(
  exec: SqlExecutor,
  catalog: CatalogClient,
  eventId: string,
  sourceVersion: number,
): Promise<IngestResult> {
  await lockEvent(exec, eventId);
  const event = await catalog.getEvent(eventId);
  if (!event) {
    await hideEvent(exec, eventId, { cancelled: false });
    return "hidden";
  }
  const products = await catalog.listProducts(eventId);
  if (!(await upsertEventItem(exec, event, products, sourceVersion))) return "stale";
  await syncProducts(exec, event, products, sourceVersion);
  return "upserted";
}

/** Handler cho topic `event.lifecycle`. */
export async function handleEventLifecycle(
  exec: SqlExecutor,
  catalog: CatalogClient,
  message: ParsedMessage,
): Promise<IngestResult> {
  switch (message.type) {
    case "EventApproved":
    case "EventUpdated":
      return ingestEvent(exec, catalog, message.data.event_id, message.data.event_version);
    case "EventCancelled":
      await hideEvent(exec, message.data.event_id, { cancelled: true });
      return "hidden";
    default:
      return "ignored";
  }
}
