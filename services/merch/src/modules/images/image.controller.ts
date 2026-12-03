import { Body, Controller, Headers, HttpCode, Param, ParseUUIDPipe, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Roles } from "@ticketing/auth-guard";
import { ProductResponse } from "../catalog/catalog.responses";
import {
  ApiOrganizerErrors,
  ApiOrganizerWrite,
  ApiProblem,
  OrganizerId,
} from "../catalog/organizer-http";
import { ConfirmImageDto, PresignImageDto, PresignImageResponse } from "./image.dto";
import { ImageService } from "./image.service";

const uuid = new ParseUUIDPipe();

@ApiTags("organizer-merch-images")
@ApiBearerAuth()
@ApiOrganizerErrors()
@ApiProblem(503, "Kho ảnh chưa cấu hình hoặc không phản hồi")
@Roles("ORGANIZER")
@Controller("organizer/products/:productId/image")
export class ImageController {
  constructor(private readonly images: ImageService) {}

  @Post("presign")
  @ApiOperation({ summary: "Xin URL PUT có chữ ký để tải ảnh thẳng lên kho ảnh" })
  @ApiOrganizerWrite(201, PresignImageResponse)
  presign(
    @OrganizerId() tenant: string,
    @Param("productId", uuid) productId: string,
    @Body() dto: PresignImageDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.images.presign(tenant, productId, dto, key);
  }

  @Post("confirm")
  @HttpCode(200)
  @ApiOperation({ summary: "Xác nhận ảnh đã tải lên và gắn vào sản phẩm" })
  @ApiOrganizerWrite(200, ProductResponse)
  confirm(
    @OrganizerId() tenant: string,
    @Param("productId", uuid) productId: string,
    @Body() dto: ConfirmImageDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.images.confirm(tenant, productId, dto, key);
  }
}
