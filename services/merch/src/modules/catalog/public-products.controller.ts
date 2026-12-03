import { Controller, Get, Header, Inject, Query } from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiProperty, ApiTags, PickType } from "@nestjs/swagger";
import { Public } from "@ticketing/auth-guard";
import { IsUUID } from "class-validator";
import { ENV } from "../../app.tokens";
import type { Env } from "../../config/env.schema";
import { PrismaService } from "../../db/prisma.service";
import { PageQuery } from "./catalog.dto";
import {
  ProductResponse,
  SkuResponse,
  page,
  productResponse,
  skuResponse,
} from "./catalog.responses";

class PublicProductQuery extends PageQuery {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  event_id!: string;
}

class PublicSku extends PickType(SkuResponse, [
  "id",
  "sku_code",
  "attributes",
  "price_vnd",
  "available",
]) {}

class PublicProduct extends PickType(ProductResponse, [
  "id",
  "name",
  "description",
  "thumbnail_url",
]) {
  @ApiProperty({ type: [PublicSku] }) skus!: PublicSku[];
}

class PublicProductPage {
  @ApiProperty({ type: [PublicProduct] }) items!: PublicProduct[];
  @ApiProperty({ type: String, format: "uuid", nullable: true }) next_cursor!: string | null;
}

@ApiTags("public-merch")
@Public()
@Controller("products")
export class PublicProductsController {
  constructor(
    private readonly db: PrismaService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Get()
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Merch đang bán của một sự kiện" })
  @ApiOkResponse({ type: PublicProductPage })
  async list(@Query() query: PublicProductQuery): Promise<PublicProductPage> {
    const rows = await this.db.product.findMany({
      where: {
        eventId: query.event_id,
        status: "ACTIVE",
        skus: { some: {} },
        id: query.cursor ? { gt: query.cursor } : undefined,
      },
      include: { skus: { include: { inventory: true }, orderBy: { createdAt: "asc" } } },
      orderBy: { id: "asc" },
      take: query.limit + 1,
    });
    return page(rows, query, (row) => {
      const { id, name, description, thumbnail_url } = productResponse(
        row,
        this.env.PUBLIC_ASSET_BASE_URL,
      );
      return {
        id,
        name,
        description,
        thumbnail_url,
        skus: row.skus.map(skuResponse).map((sku) => ({
          id: sku.id,
          sku_code: sku.sku_code,
          attributes: sku.attributes,
          price_vnd: sku.price_vnd,
          available: sku.available,
        })),
      };
    });
  }
}
