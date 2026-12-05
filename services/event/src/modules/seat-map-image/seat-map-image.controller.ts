import { Body, Controller, Headers, HttpCode, Param, ParseUUIDPipe, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Roles } from "@ticketing/auth-guard";
import { ApiOrganizerErrors, ApiOrganizerWrite, OrganizerId } from "../organizer/organizer-http";
import {
  ConfirmSeatMapImageDto,
  ConfirmSeatMapImageResponse,
  PresignSeatMapImageDto,
  PresignSeatMapImageResponse,
} from "./seat-map-image.dto";
import { SeatMapImageService } from "./seat-map-image.service";

const uuid = new ParseUUIDPipe();

@ApiTags("organizer-seat-map-image")
@ApiBearerAuth()
@ApiOrganizerErrors()
@Roles("ORGANIZER")
@Controller("organizer/events/:eventId/seat-map-image")
export class SeatMapImageController {
  constructor(private readonly images: SeatMapImageService) {}

  @Post("presign")
  @HttpCode(201)
  @ApiOperation({ summary: "Xin URL PUT có chữ ký để tải ảnh nền sơ đồ thẳng lên kho ảnh" })
  @ApiOrganizerWrite(201, PresignSeatMapImageResponse)
  presign(
    @OrganizerId() tenant: string,
    @Param("eventId", uuid) eventId: string,
    @Body() dto: PresignSeatMapImageDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.images.presign(tenant, eventId, dto, key);
  }

  @Post("confirm")
  @HttpCode(200)
  @ApiOperation({
    summary: "Xác nhận ảnh đã tải lên, xử lý thành WebP công khai và trả image_key để đặt làm nền",
  })
  @ApiOrganizerWrite(200, ConfirmSeatMapImageResponse)
  confirm(
    @OrganizerId() tenant: string,
    @Param("eventId", uuid) eventId: string,
    @Body() dto: ConfirmSeatMapImageDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.images.confirm(tenant, eventId, dto, key);
  }
}
