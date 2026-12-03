import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Roles } from "@ticketing/auth-guard";
import {
  AdjustStockDto,
  CreateProductDto,
  CreateSkuDto,
  DeleteQuery,
  PageQuery,
  ProductQuery,
  UpdateProductDto,
  UpdateSkuDto,
} from "./catalog.dto";
import {
  CategoryResponse,
  ProductPage,
  ProductResponse,
  SkuPage,
  SkuResponse,
} from "./catalog.responses";
import { CatalogService } from "./catalog.service";
import {
  ApiOrganizerDelete,
  ApiOrganizerErrors,
  ApiOrganizerWrite,
  ApiProblem,
  OrganizerId,
} from "./organizer-http";

const uuid = new ParseUUIDPipe();

@ApiTags("organizer-merch-categories")
@ApiBearerAuth()
@ApiOrganizerErrors()
@Roles("ORGANIZER")
@Controller("organizer/categories")
export class CategoriesController {
  constructor(private readonly catalog: CatalogService) {}

  @Get()
  @ApiOperation({ summary: "Nhóm hàng dùng chung cho mọi Organizer" })
  @ApiOkResponse({ type: [CategoryResponse] })
  list() {
    return this.catalog.listCategories();
  }
}

@ApiTags("organizer-merch-products")
@ApiBearerAuth()
@ApiOrganizerErrors()
@Roles("ORGANIZER")
@Controller("organizer/products")
export class ProductsController {
  constructor(private readonly catalog: CatalogService) {}

  @Get()
  @ApiOkResponse({ type: ProductPage })
  list(@OrganizerId() tenant: string, @Query() query: ProductQuery) {
    return this.catalog.listProducts(tenant, query);
  }

  @Get(":id")
  @ApiOkResponse({ type: ProductResponse })
  get(@OrganizerId() tenant: string, @Param("id", uuid) id: string) {
    return this.catalog.getProduct(tenant, id);
  }

  @Post()
  @ApiOperation({ summary: "Tạo sản phẩm cho một sự kiện của chính Organizer" })
  @ApiOrganizerWrite(201, ProductResponse)
  @ApiProblem(503, "Không xác minh được sự kiện với event-service")
  create(
    @OrganizerId() tenant: string,
    @Body() dto: CreateProductDto,
    @Headers("authorization") authorization: string,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.catalog.createProduct(tenant, dto, authorization, key);
  }

  @Patch(":id")
  @ApiOrganizerWrite(200, ProductResponse)
  update(
    @OrganizerId() tenant: string,
    @Param("id", uuid) id: string,
    @Body() dto: UpdateProductDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.catalog.updateProduct(tenant, id, dto, key);
  }

  @Delete(":id")
  @HttpCode(204)
  @ApiOperation({ summary: "Xóa sản phẩm chưa có SKU; đã có SKU thì chuyển sang INACTIVE" })
  @ApiOrganizerDelete()
  remove(
    @OrganizerId() tenant: string,
    @Param("id", uuid) id: string,
    @Query() query: DeleteQuery,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.catalog.deleteProduct(tenant, id, query.version, key);
  }
}

@ApiTags("organizer-merch-skus")
@ApiBearerAuth()
@ApiOrganizerErrors()
@Roles("ORGANIZER")
@Controller("organizer/products/:productId/skus")
export class SkusController {
  constructor(private readonly catalog: CatalogService) {}

  @Get()
  @ApiOkResponse({ type: SkuPage })
  list(
    @OrganizerId() tenant: string,
    @Param("productId", uuid) productId: string,
    @Query() query: PageQuery,
  ) {
    return this.catalog.listSkus(tenant, productId, query);
  }

  @Get(":id")
  @ApiOkResponse({ type: SkuResponse })
  get(
    @OrganizerId() tenant: string,
    @Param("productId", uuid) productId: string,
    @Param("id", uuid) id: string,
  ) {
    return this.catalog.getSku(tenant, productId, id);
  }

  @Post()
  @ApiOrganizerWrite(201, SkuResponse)
  create(
    @OrganizerId() tenant: string,
    @Param("productId", uuid) productId: string,
    @Body() dto: CreateSkuDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.catalog.createSku(tenant, productId, dto, key);
  }

  @Patch(":id")
  @ApiOrganizerWrite(200, SkuResponse)
  update(
    @OrganizerId() tenant: string,
    @Param("productId", uuid) productId: string,
    @Param("id", uuid) id: string,
    @Body() dto: UpdateSkuDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.catalog.updateSku(tenant, productId, id, dto, key);
  }

  @Delete(":id")
  @HttpCode(204)
  @ApiOperation({ summary: "Xóa SKU chưa từng có biến động kho" })
  @ApiOrganizerDelete()
  remove(
    @OrganizerId() tenant: string,
    @Param("productId", uuid) productId: string,
    @Param("id", uuid) id: string,
    @Query() query: DeleteQuery,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.catalog.deleteSku(tenant, productId, id, query.version, key);
  }

  @Post(":id/stock-adjustments")
  @HttpCode(200)
  @ApiOperation({ summary: "Nhập thêm hoặc giảm tồn kho; ghi một dòng vào sổ biến động" })
  @ApiOrganizerWrite(200, SkuResponse)
  adjust(
    @OrganizerId() tenant: string,
    @Param("productId", uuid) productId: string,
    @Param("id", uuid) id: string,
    @Body() dto: AdjustStockDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.catalog.adjustStock(tenant, productId, id, dto, key);
  }
}
