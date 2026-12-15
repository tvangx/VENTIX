import { Body, Controller, Get, Header, Headers, HttpCode, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiProperty, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Roles, type AuthUser } from "@ticketing/auth-guard";
import { IsOptional, IsString, IsUUID, MaxLength } from "class-validator";
import { PageQuery } from "../catalog/catalog.dto";
import {
  ApiOrganizerErrors,
  ApiOrganizerWrite,
  ApiProblem,
  OrganizerId,
} from "../catalog/organizer-http";
import { PickupsService } from "./pickups.service";

const STATUSES = ["PENDING", "PICKED_UP", "CANCELLED"];

class PickupQuery extends PageQuery {
  @ApiProperty({ format: "uuid", required: false, description: "Chỉ lấy mã của đơn này" })
  @IsOptional()
  @IsUUID()
  order_id?: string;
}

class PickupCodeDto {
  @ApiProperty({ maxLength: 64, description: "Nội dung QR hoặc mã gõ tay, ví dụ 7K2QM-9XR4T" })
  @IsString()
  @MaxLength(64)
  code!: string;
}

class PickupItemResponse {
  @ApiProperty({ format: "uuid" }) sku_id!: string;
  @ApiProperty() product_name!: string;
  @ApiProperty({ type: "object", additionalProperties: { type: "string" } })
  attributes!: Record<string, string>;
  @ApiProperty({ type: String, format: "uri", nullable: true }) thumbnail_url!: string | null;
  @ApiProperty({ type: "integer", minimum: 1 }) quantity!: number;
}

class PickupResponse {
  @ApiProperty({ format: "uuid" }) id!: string;
  @ApiProperty({ format: "uuid" }) order_id!: string;
  @ApiProperty({ format: "uuid" }) event_id!: string;
  @ApiProperty({ enum: STATUSES, description: "CANCELLED: đơn đã hoàn tiền" }) status!: string;
  @ApiProperty({ type: String, format: "date-time", nullable: true }) picked_up_at!: string | null;
  @ApiProperty({ format: "date-time" }) created_at!: string;
  @ApiProperty({ type: [PickupItemResponse] }) items!: PickupItemResponse[];
}

class MyPickupResponse extends PickupResponse {
  @ApiProperty({ description: "Mã để đọc hoặc gõ tay" }) code!: string;
  @ApiProperty({ description: "Nội dung QR đưa ở quầy merch" }) qr_payload!: string;
}

class MyPickupPage {
  @ApiProperty({ type: [MyPickupResponse] }) items!: MyPickupResponse[];
  @ApiProperty({ type: String, format: "uuid", nullable: true }) next_cursor!: string | null;
}

@ApiTags("merch-pickups")
@ApiBearerAuth()
@Controller("pickups")
export class PickupsController {
  constructor(private readonly pickups: PickupsService) {}

  @Get()
  @Header("Cache-Control", "private, no-store")
  @ApiOperation({ summary: "Merch cần nhận của người đang đăng nhập, mới nhất trước" })
  @ApiOkResponse({ type: MyPickupPage })
  list(@CurrentUser() user: AuthUser, @Query() query: PickupQuery): Promise<MyPickupPage> {
    return this.pickups.listMine(user.userId, query);
  }
}

/** Quầy phát merch. Mã nằm trong body, không trong URL, để không lọt vào log truy cập. */
@ApiTags("merch-pickup-desk")
@ApiBearerAuth()
@ApiOrganizerErrors()
@Roles("ORGANIZER", "STAFF")
@Controller("pickup-desk")
export class PickupDeskController {
  constructor(private readonly pickups: PickupsService) {}

  @Post("lookup")
  @HttpCode(200)
  @Header("Cache-Control", "private, no-store")
  @ApiOperation({ summary: "Xem các món của đơn theo mã nhận hàng" })
  @ApiOkResponse({ type: PickupResponse })
  @ApiProblem(503, "Không kiểm tra được phân công của nhân viên")
  lookup(
    @CurrentUser() user: AuthUser,
    @OrganizerId() organizerId: string,
    @Headers("authorization") authorization: string,
    @Body() dto: PickupCodeDto,
  ): Promise<PickupResponse> {
    return this.pickups.lookup({ user, organizerId, authorization }, dto.code);
  }

  @Post("hand-over")
  @HttpCode(200)
  @Header("Cache-Control", "private, no-store")
  @ApiOperation({ summary: "Đánh dấu đã phát cả đơn; gửi lại cùng Idempotency-Key thì an toàn" })
  @ApiOrganizerWrite(200, PickupResponse)
  @ApiProblem(503, "Không kiểm tra được phân công của nhân viên")
  handOver(
    @CurrentUser() user: AuthUser,
    @OrganizerId() organizerId: string,
    @Headers("authorization") authorization: string,
    @Body() dto: PickupCodeDto,
    @Headers("idempotency-key") key?: string,
  ): Promise<PickupResponse> {
    return this.pickups.handOver({ user, organizerId, authorization }, dto.code, key);
  }
}
