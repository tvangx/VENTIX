import { Injectable } from "@nestjs/common";
import { ProblemException } from "@ticketing/common";
import type { Prisma, Product } from "../../../generated/client";
import { PrismaService } from "../../db/prisma.service";
import {
  MAX_DB_INT,
  type AdjustStockDto,
  type CreateProductDto,
  type CreateSkuDto,
  type PageQuery,
  type ProductQuery,
  type UpdateProductDto,
  type UpdateSkuDto,
} from "./catalog.dto";
import type { SkuWithInventory } from "./catalog.responses";
import { notFound, versionConflict } from "./organizer-writes";

type Tx = Prisma.TransactionClient;

function paging(query: PageQuery) {
  return { take: query.limit + 1, orderBy: { id: "asc" as const } };
}

function after(query: PageQuery) {
  return query.cursor ? { gt: query.cursor } : undefined;
}

/** Mọi truy vấn đều lọc theo organizerId: tài nguyên của tenant khác coi như không tồn tại. */
@Injectable()
export class CatalogRepository {
  constructor(private readonly db: PrismaService) {}

  listCategories() {
    return this.db.category.findMany({ orderBy: { name: "asc" } });
  }

  listProducts(organizerId: string, query: ProductQuery) {
    return this.db.product.findMany({
      where: { organizerId, eventId: query.event_id, id: after(query) },
      ...paging(query),
    });
  }

  product(organizerId: string, id: string, tx: Tx = this.db) {
    return tx.product.findFirst({ where: { id, organizerId } });
  }

  async createProduct(tx: Tx, organizerId: string, dto: CreateProductDto) {
    await this.checkCategory(tx, dto.category_id);
    return tx.product.create({
      data: {
        organizerId,
        eventId: dto.event_id,
        categoryId: dto.category_id,
        name: dto.name,
        description: dto.description,
        status: dto.status,
      },
    });
  }

  async updateProduct(tx: Tx, organizerId: string, id: string, dto: UpdateProductDto) {
    if (dto.category_id) await this.checkCategory(tx, dto.category_id);
    return this.writeProduct(tx, organizerId, id, dto.version, {
      categoryId: dto.category_id,
      name: dto.name,
      description: dto.description,
      status: dto.status,
    });
  }

  setImage(tx: Tx, organizerId: string, id: string, version: number, imageKey: string) {
    return this.writeProduct(tx, organizerId, id, version, { imageKey });
  }

  async deleteProduct(tx: Tx, organizerId: string, id: string, version: number) {
    const { count } = await tx.product.deleteMany({ where: { id, organizerId, version } });
    if (count === 0) throw await this.missingProduct(tx, organizerId, id);
  }

  listSkus(productId: string, query: PageQuery) {
    return this.db.sku.findMany({
      where: { productId, id: after(query) },
      include: { inventory: true },
      ...paging(query),
    });
  }

  sku(organizerId: string, productId: string, id: string, tx: Tx = this.db) {
    return tx.sku.findFirst({
      where: { id, productId, product: { organizerId } },
      include: { inventory: true },
    });
  }

  async createSku(tx: Tx, organizerId: string, productId: string, dto: CreateSkuDto) {
    if (!(await this.product(organizerId, productId, tx))) throw notFound();
    return tx.sku.create({
      data: {
        productId,
        skuCode: dto.sku_code,
        attributes: dto.attributes,
        priceVnd: BigInt(dto.price_vnd),
        inventory: {
          create: { onHand: dto.on_hand, lowStockThreshold: dto.low_stock_threshold },
        },
        ...(dto.on_hand > 0 && {
          movements: { create: { delta: dto.on_hand, reason: "INITIAL" } },
        }),
      },
      include: { inventory: true },
    });
  }

  async updateSku(
    tx: Tx,
    organizerId: string,
    productId: string,
    id: string,
    dto: UpdateSkuDto,
  ): Promise<SkuWithInventory> {
    const { count } = await tx.sku.updateMany({
      where: { id, productId, version: dto.version, product: { organizerId } },
      data: {
        skuCode: dto.sku_code,
        attributes: dto.attributes,
        priceVnd: dto.price_vnd === undefined ? undefined : BigInt(dto.price_vnd),
        version: { increment: 1 },
      },
    });
    if (count === 0) throw await this.missingSku(tx, organizerId, productId, id);
    if (dto.low_stock_threshold !== undefined) {
      await tx.inventory.update({
        where: { skuId: id },
        data: { lowStockThreshold: dto.low_stock_threshold, version: { increment: 1 } },
      });
    }
    return this.requireSku(tx, organizerId, productId, id);
  }

  async deleteSku(tx: Tx, organizerId: string, productId: string, id: string, version: number) {
    const { count } = await tx.sku.deleteMany({
      where: { id, productId, version, product: { organizerId } },
    });
    if (count === 0) throw await this.missingSku(tx, organizerId, productId, id);
  }

  /** Kiểm tra và ghi trong một câu UPDATE: không bao giờ xuống dưới số hàng đang giữ cho đơn. */
  async adjustStock(
    tx: Tx,
    organizerId: string,
    productId: string,
    id: string,
    dto: AdjustStockDto,
  ): Promise<SkuWithInventory> {
    await this.requireSku(tx, organizerId, productId, id);
    const updated = await tx.$executeRaw`
      UPDATE inventory
      SET on_hand = on_hand + ${dto.delta}::int, version = version + 1, updated_at = now()
      WHERE sku_id = ${id}::uuid
        AND on_hand::bigint + ${dto.delta}::int BETWEEN reserved AND ${MAX_DB_INT}::int
    `;
    if (updated === 0) {
      throw new ProblemException(
        "STOCK_OUT_OF_RANGE",
        409,
        "Tồn kho sau điều chỉnh thấp hơn số hàng đang giữ cho đơn hoặc vượt giới hạn",
      );
    }
    await tx.stockMovement.create({ data: { skuId: id, delta: dto.delta, reason: dto.reason } });
    return this.requireSku(tx, organizerId, productId, id);
  }

  private async writeProduct(
    tx: Tx,
    organizerId: string,
    id: string,
    version: number,
    data: Prisma.ProductUncheckedUpdateManyInput,
  ): Promise<Product> {
    const { count } = await tx.product.updateMany({
      where: { id, organizerId, version },
      data: { ...data, version: { increment: 1 } },
    });
    const product = count > 0 ? await this.product(organizerId, id, tx) : null;
    if (!product) throw await this.missingProduct(tx, organizerId, id);
    return product;
  }

  private async checkCategory(tx: Tx, id: string) {
    if (!(await tx.category.findUnique({ where: { id } }))) {
      throw new ProblemException("INVALID_CATEGORY", 400, "Nhóm hàng không tồn tại");
    }
  }

  private async requireSku(tx: Tx, organizerId: string, productId: string, id: string) {
    const sku = await this.sku(organizerId, productId, id, tx);
    if (!sku) throw notFound();
    return sku;
  }

  /** Ghi có điều kiện không trúng dòng nào: phân biệt "không có" với "phiên bản cũ". */
  private async missingProduct(tx: Tx, organizerId: string, id: string) {
    return (await this.product(organizerId, id, tx)) ? versionConflict() : notFound();
  }

  private async missingSku(tx: Tx, organizerId: string, productId: string, id: string) {
    return (await this.sku(organizerId, productId, id, tx)) ? versionConflict() : notFound();
  }
}
