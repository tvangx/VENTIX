import { Inject, Injectable } from "@nestjs/common";
import { ProblemException } from "@ticketing/common";
import type { Product } from "../../../generated/client";
import { ENV } from "../../app.tokens";
import { EventOwnershipClient } from "../../clients/event-ownership.client";
import type { Env } from "../../config/env.schema";
import type {
  AdjustStockDto,
  CreateProductDto,
  CreateSkuDto,
  PageQuery,
  ProductQuery,
  UpdateProductDto,
  UpdateSkuDto,
} from "./catalog.dto";
import { CatalogRepository } from "./catalog.repository";
import { categoryResponse, page, productResponse, skuResponse } from "./catalog.responses";
import { OrganizerWrites, notFound } from "./organizer-writes";

function required<T>(row: T | null): T {
  if (!row) throw notFound();
  return row;
}

function requireChanges(dto: object) {
  if (!Object.entries(dto).some(([name, value]) => name !== "version" && value !== undefined)) {
    throw new ProblemException("EMPTY_PATCH", 400, "Cần ít nhất một trường thay đổi");
  }
}

@Injectable()
export class CatalogService {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly repo: CatalogRepository,
    private readonly writes: OrganizerWrites,
    private readonly events: EventOwnershipClient,
  ) {}

  private readonly toProduct = (row: Product) =>
    productResponse(row, this.env.PUBLIC_ASSET_BASE_URL);

  async listCategories() {
    return (await this.repo.listCategories()).map(categoryResponse);
  }

  async listProducts(tenant: string, query: ProductQuery) {
    return page(await this.repo.listProducts(tenant, query), query, this.toProduct);
  }

  async getProduct(tenant: string, id: string) {
    return this.toProduct(required(await this.repo.product(tenant, id)));
  }

  async createProduct(
    tenant: string,
    dto: CreateProductDto,
    authorization: string,
    key: string | undefined,
  ) {
    // Gọi mạng trước khi mở transaction để không giữ kết nối DB trong lúc chờ event-service.
    await this.events.assertOwned(dto.event_id, authorization);
    return this.writes.run(tenant, key, "POST products", dto, async (tx) =>
      this.toProduct(await this.repo.createProduct(tx, tenant, dto)),
    );
  }

  updateProduct(tenant: string, id: string, dto: UpdateProductDto, key: string | undefined) {
    requireChanges(dto);
    return this.writes.run(tenant, key, `PATCH products/${id}`, dto, async (tx) =>
      this.toProduct(await this.repo.updateProduct(tx, tenant, id, dto)),
    );
  }

  async deleteProduct(tenant: string, id: string, version: number, key: string | undefined) {
    await this.writes.run(tenant, key, `DELETE products/${id}`, { version }, async (tx) => {
      await this.repo.deleteProduct(tx, tenant, id, version);
      return {};
    });
  }

  async listSkus(tenant: string, productId: string, query: PageQuery) {
    required(await this.repo.product(tenant, productId));
    return page(await this.repo.listSkus(productId, query), query, skuResponse);
  }

  async getSku(tenant: string, productId: string, id: string) {
    return skuResponse(required(await this.repo.sku(tenant, productId, id)));
  }

  createSku(tenant: string, productId: string, dto: CreateSkuDto, key: string | undefined) {
    return this.writes.run(tenant, key, `POST products/${productId}/skus`, dto, async (tx) =>
      skuResponse(await this.repo.createSku(tx, tenant, productId, dto)),
    );
  }

  updateSku(
    tenant: string,
    productId: string,
    id: string,
    dto: UpdateSkuDto,
    key: string | undefined,
  ) {
    requireChanges(dto);
    const operation = `PATCH products/${productId}/skus/${id}`;
    return this.writes.run(tenant, key, operation, dto, async (tx) =>
      skuResponse(await this.repo.updateSku(tx, tenant, productId, id, dto)),
    );
  }

  async deleteSku(
    tenant: string,
    productId: string,
    id: string,
    version: number,
    key: string | undefined,
  ) {
    const operation = `DELETE products/${productId}/skus/${id}`;
    await this.writes.run(tenant, key, operation, { version }, async (tx) => {
      await this.repo.deleteSku(tx, tenant, productId, id, version);
      return {};
    });
  }

  adjustStock(
    tenant: string,
    productId: string,
    id: string,
    dto: AdjustStockDto,
    key: string | undefined,
  ) {
    const operation = `POST products/${productId}/skus/${id}/stock-adjustments`;
    return this.writes.run(tenant, key, operation, dto, async (tx) =>
      skuResponse(await this.repo.adjustStock(tx, tenant, productId, id, dto)),
    );
  }
}
