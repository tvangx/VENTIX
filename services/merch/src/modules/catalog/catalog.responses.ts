import { ApiProperty } from "@nestjs/swagger";
import type { Category, Inventory, Product, Sku } from "../../../generated/client";
import { publicAssetUrl, thumbnailKeyFor } from "../images/image-file";
import { MAX_DB_INT, PRODUCT_STATUSES, type PageQuery } from "./catalog.dto";

export class CategoryResponse {
  @ApiProperty({ format: "uuid" }) id!: string;
  @ApiProperty({ maxLength: 128 }) name!: string;
}

export class ProductResponse {
  @ApiProperty({ format: "uuid" }) id!: string;
  @ApiProperty({ format: "uuid" }) organizer_id!: string;
  @ApiProperty({ format: "uuid" }) event_id!: string;
  @ApiProperty({ format: "uuid" }) category_id!: string;
  @ApiProperty({ maxLength: 255 }) name!: string;
  @ApiProperty({ maxLength: 5000 }) description!: string;
  @ApiProperty({ enum: PRODUCT_STATUSES }) status!: string;
  @ApiProperty({ type: String, format: "uri", nullable: true }) image_url!: string | null;
  @ApiProperty({ type: String, format: "uri", nullable: true }) thumbnail_url!: string | null;
  @ApiProperty({ minimum: 0 }) version!: number;
  @ApiProperty({ format: "date-time" }) created_at!: string;
  @ApiProperty({ format: "date-time" }) updated_at!: string;
}

export class SkuResponse {
  @ApiProperty({ format: "uuid" }) id!: string;
  @ApiProperty({ format: "uuid" }) product_id!: string;
  @ApiProperty({ maxLength: 64 }) sku_code!: string;
  @ApiProperty({ type: "object", additionalProperties: { type: "string" } })
  attributes!: Record<string, string>;
  @ApiProperty({ minimum: 0 }) price_vnd!: number;
  @ApiProperty({ minimum: 0, maximum: MAX_DB_INT }) on_hand!: number;
  @ApiProperty({ minimum: 0, description: "Đang giữ cho đơn chưa thanh toán" }) reserved!: number;
  @ApiProperty({ minimum: 0, description: "Còn bán được = on_hand - reserved" }) available!: number;
  @ApiProperty({ minimum: 0 }) low_stock_threshold!: number;
  @ApiProperty({ minimum: 0 }) version!: number;
  @ApiProperty({ format: "date-time" }) created_at!: string;
  @ApiProperty({ format: "date-time" }) updated_at!: string;
}

export class ProductPage {
  @ApiProperty({ type: [ProductResponse] }) items!: ProductResponse[];
  @ApiProperty({ type: String, format: "uuid", nullable: true }) next_cursor!: string | null;
}

export class SkuPage {
  @ApiProperty({ type: [SkuResponse] }) items!: SkuResponse[];
  @ApiProperty({ type: String, format: "uuid", nullable: true }) next_cursor!: string | null;
}

export type SkuWithInventory = Sku & { inventory: Inventory | null };

export function categoryResponse(row: Category) {
  return { id: row.id, name: row.name };
}

export function productResponse(row: Product, assetBaseUrl: string | undefined) {
  return {
    id: row.id,
    organizer_id: row.organizerId,
    event_id: row.eventId,
    category_id: row.categoryId,
    name: row.name,
    description: row.description,
    status: row.status,
    image_url: publicAssetUrl(assetBaseUrl, row.imageKey),
    thumbnail_url: publicAssetUrl(assetBaseUrl, thumbnailKeyFor(row.imageKey)),
    version: row.version,
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
  };
}

export function skuResponse(row: SkuWithInventory) {
  const onHand = row.inventory?.onHand ?? 0;
  const reserved = row.inventory?.reserved ?? 0;
  return {
    id: row.id,
    product_id: row.productId,
    sku_code: row.skuCode,
    attributes: row.attributes as Record<string, string>,
    price_vnd: Number(row.priceVnd),
    on_hand: onHand,
    reserved,
    available: onHand - reserved,
    low_stock_threshold: row.inventory?.lowStockThreshold ?? 0,
    version: row.version,
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
  };
}

export function page<Row extends { id: string }, Item>(
  rows: Row[],
  query: PageQuery,
  map: (row: Row) => Item,
) {
  const items = rows.slice(0, query.limit);
  return {
    items: items.map(map),
    next_cursor: rows.length > query.limit ? (items.at(-1)?.id ?? null) : null,
  };
}
