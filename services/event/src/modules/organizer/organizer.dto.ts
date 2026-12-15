import { Transform } from "class-transformer";
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from "class-validator";
import {
  ApiProperty,
  ApiPropertyOptional,
  ApiSchema,
  getSchemaPath,
  IntersectionType,
  PartialType,
} from "@nestjs/swagger";

export const MAX_DB_INT = 2147483647;
const TIME_ZONE = /T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

export function queryInteger(value: unknown) {
  return typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
}

export class PageQuery {
  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional()
  @IsUUID()
  cursor?: string;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @Transform(({ value }) => queryInteger(value))
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
}

export class VersionDto {
  @ApiProperty({ minimum: 0, maximum: MAX_DB_INT })
  @IsInt()
  @Min(0)
  @Max(MAX_DB_INT)
  version!: number;
}

export class DeleteQuery extends VersionDto {
  @Transform(({ value }) => queryInteger(value))
  declare version: number;
}

export class CreateVenueDto {
  @ApiProperty({ maxLength: 255 })
  @IsString()
  @Matches(/\S/)
  @MaxLength(255)
  name!: string;

  @ApiProperty({ maxLength: 512 })
  @IsString()
  @Matches(/\S/)
  @MaxLength(512)
  address!: string;

  @ApiProperty({ minimum: 1, maximum: MAX_DB_INT })
  @IsInt()
  @Min(1)
  @Max(MAX_DB_INT)
  capacity!: number;
}

export class UpdateVenueDto extends IntersectionType(
  PartialType(CreateVenueDto, { skipNullProperties: false }),
  VersionDto,
) {}

export class CreateEventDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  venue_id!: string;

  @ApiProperty({ maxLength: 255 })
  @IsString()
  @Matches(/\S/)
  @MaxLength(255)
  title!: string;

  @ApiProperty({ maxLength: 10000 })
  @IsString()
  @MaxLength(10000)
  description!: string;

  @ApiPropertyOptional({ type: String, maxLength: 512, nullable: true })
  @IsOptional()
  @IsString()
  @Matches(/\S/)
  @MaxLength(512)
  banner_key?: string | null;

  @ApiProperty({ format: "date-time" })
  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(TIME_ZONE)
  start_at!: string;

  @ApiProperty({ format: "date-time" })
  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(TIME_ZONE)
  end_at!: string;
}

export class UpdateEventDto extends IntersectionType(
  PartialType(CreateEventDto, { skipNullProperties: false }),
  VersionDto,
) {}

export class CreateTicketClassDto {
  @ApiProperty({ maxLength: 128 })
  @IsString()
  @Matches(/\S/)
  @MaxLength(128)
  name!: string;

  @ApiProperty({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  price_vnd!: number;

  @ApiProperty({ minimum: 1, maximum: MAX_DB_INT })
  @IsInt()
  @Min(1)
  @Max(MAX_DB_INT)
  capacity!: number;

  @ApiProperty({ enum: ["SEATED", "GA"] })
  @IsIn(["SEATED", "GA"])
  kind!: "SEATED" | "GA";
}

export class UpdateTicketClassDto extends IntersectionType(
  PartialType(CreateTicketClassDto, { skipNullProperties: false }),
  VersionDto,
) {}

export class CreateSalePhaseDto {
  @ApiProperty({ format: "date-time" })
  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(TIME_ZONE)
  starts_at!: string;

  @ApiProperty({ format: "date-time" })
  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(TIME_ZONE)
  ends_at!: string;

  @ApiPropertyOptional({ default: false })
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsBoolean()
  queue_enabled?: boolean;

  @ApiProperty({ minimum: 1, maximum: MAX_DB_INT })
  @IsInt()
  @Min(1)
  @Max(MAX_DB_INT)
  admit_rate!: number;

  @ApiProperty({ minimum: 1, maximum: MAX_DB_INT })
  @IsInt()
  @Min(1)
  @Max(MAX_DB_INT)
  per_user_limit!: number;

  @ApiPropertyOptional({ default: false })
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsBoolean()
  require_kyc?: boolean;
}

export class UpdateSalePhaseDto extends IntersectionType(
  PartialType(CreateSalePhaseDto, { skipNullProperties: false }),
  VersionDto,
) {}

class SeatMapRowDto {
  @ApiProperty({ maxLength: 16 }) label!: string;
  @ApiProperty({ minimum: 1, maximum: 1000 }) seats!: number;
  @ApiProperty({ format: "uuid" }) ticket_class_id!: string;
}

class SeatMapCanvasDto {
  @ApiProperty({ minimum: 0, exclusiveMinimum: true, maximum: 10000 }) width!: number;
  @ApiProperty({ minimum: 0, exclusiveMinimum: true, maximum: 10000 }) height!: number;
}

// Hai schema phải khớp `z.union([boxPlacement, polygonPlacement])` (strict) trong seat-map.layout.ts.
// Khai báo qua hằng vì kiểu của ApiSchema chưa liệt kê `additionalProperties`.
const BOX_SCHEMA = { description: "Khung chữ nhật hoặc elip", additionalProperties: false };
const POLYGON_SCHEMA = {
  description: "Đa giác; không nhận x, y, width, height, rotation",
  additionalProperties: false,
};

@ApiSchema(BOX_SCHEMA)
export class SeatMapBoxPlacementDto {
  @ApiProperty({ type: String, enum: ["rect", "ellipse"] })
  shape!: "rect" | "ellipse";

  @ApiProperty({ minimum: 0, maximum: 10000, description: "Cạnh trái của khung" })
  x!: number;

  @ApiProperty({ minimum: 0, maximum: 10000, description: "Cạnh trên của khung" })
  y!: number;

  @ApiProperty({ minimum: 0, exclusiveMinimum: true, maximum: 10000 })
  width!: number;

  @ApiProperty({ minimum: 0, exclusiveMinimum: true, maximum: 10000 })
  height!: number;

  // Không khai `default`: client sinh từ OpenAPI sẽ coi trường có default là bắt buộc.
  @ApiPropertyOptional({
    minimum: -360,
    maximum: 360,
    description: "Độ, theo chiều kim đồng hồ, quanh tâm khung; bỏ trống nghĩa là 0",
  })
  rotation?: number;
}

@ApiSchema(POLYGON_SCHEMA)
export class SeatMapPolygonPlacementDto {
  @ApiProperty({
    type: "object",
    required: ["polygon"],
    selfRequired: true,
    additionalProperties: false,
    properties: {
      polygon: {
        type: "array",
        minItems: 3,
        maxItems: 50,
        items: {
          type: "array",
          minItems: 2,
          maxItems: 2,
          items: { type: "number", minimum: 0, maximum: 10000 },
        },
      },
    },
  })
  shape!: { polygon: number[][] };
}

type SeatMapPlacement = SeatMapBoxPlacementDto | SeatMapPolygonPlacementDto;

function placementSchema(description?: string) {
  return {
    oneOf: [
      { $ref: getSchemaPath(SeatMapBoxPlacementDto) },
      { $ref: getSchemaPath(SeatMapPolygonPlacementDto) },
    ],
    description,
  };
}

const POSITION_DESCRIPTION =
  "Có ở tất cả Khu (zones[].blocks[]) và khu đứng, hoặc không có ở đâu cả; cần canvas";

class SeatMapBlockDto {
  @ApiProperty({ maxLength: 128 }) name!: string;
  @ApiProperty({ type: [SeatMapRowDto] }) rows!: SeatMapRowDto[];

  @ApiPropertyOptional(placementSchema(POSITION_DESCRIPTION))
  position?: SeatMapPlacement;
}

class SeatMapZoneDto {
  @ApiProperty({ maxLength: 128 }) name!: string;
  @ApiProperty({ type: [SeatMapBlockDto] }) blocks!: SeatMapBlockDto[];
}

class SeatMapGaAreaDto {
  @ApiProperty({ maxLength: 128 }) name!: string;
  @ApiProperty({ format: "uuid", description: "Hạng vé GA, mỗi hạng chỉ gắn một khu đứng" })
  ticket_class_id!: string;

  @ApiPropertyOptional(placementSchema(POSITION_DESCRIPTION))
  position?: SeatMapPlacement;
}

class SeatMapBackgroundDto {
  @ApiProperty({
    maxLength: 512,
    pattern: "^public/seat-maps/[0-9a-f-]{36}/[0-9a-f-]{36}\\.webp$",
    description:
      "image_key do bước confirm của /seat-map-image trả về, phải thuộc đúng sự kiện này. Bỏ trường `background` để xóa nền",
  })
  image_key!: string;
  @ApiProperty({ minimum: 0, maximum: 10000, description: "Cạnh trái, theo tọa độ canvas" })
  x!: number;
  @ApiProperty({ minimum: 0, maximum: 10000, description: "Cạnh trên, theo tọa độ canvas" })
  y!: number;
  @ApiProperty({ minimum: 0, exclusiveMinimum: true, maximum: 10000 }) width!: number;
  @ApiProperty({ minimum: 0, exclusiveMinimum: true, maximum: 10000 }) height!: number;
  @ApiProperty({ minimum: 0, maximum: 1, description: "Độ đậm của ảnh nền khi vẽ" })
  opacity!: number;
}

class SeatMapStandDto {
  @ApiProperty({ pattern: "^[A-Za-z0-9_-]{1,64}$", description: "Tên mesh khán đài trong mô hình" })
  mesh!: string;
  @ApiProperty({ maxLength: 128, description: "Tên zone trong layout" }) zone!: string;
  @ApiProperty({ maxLength: 128, description: "Tên Khu thuộc zone đó" }) block!: string;
}

class SeatMapModel3dDto {
  @ApiProperty({
    maxLength: 64,
    pattern: "^[a-z0-9]+(-[a-z0-9]+)*$",
    description: "Khóa mô hình 3D có sẵn trên web; web không biết khóa này thì dùng sơ đồ 2D",
  })
  key!: string;
  @ApiProperty({ type: [SeatMapStandDto], minItems: 1, maxItems: 1000 })
  stands!: SeatMapStandDto[];
}

class SeatMapLayoutDto {
  @ApiPropertyOptional({
    type: SeatMapCanvasDto,
    description: "Hệ tọa độ (gốc trên-trái, y xuống); bắt buộc khi có stage hoặc position",
  })
  canvas?: SeatMapCanvasDto;

  @ApiPropertyOptional(placementSchema())
  stage?: SeatMapPlacement;

  @ApiPropertyOptional({
    type: SeatMapBackgroundDto,
    description:
      "Ảnh nền để đối chiếu khi vẽ sơ đồ; cần canvas và nằm gọn trong canvas. Lỗi: 400 INVALID_BACKGROUND",
  })
  background?: SeatMapBackgroundDto;

  @ApiProperty({
    type: [SeatMapZoneDto],
    maxItems: 100,
    description: "Được phép rỗng nếu có ga_areas (sự kiện toàn vé đứng)",
  })
  zones!: SeatMapZoneDto[];

  @ApiPropertyOptional({ type: [SeatMapGaAreaDto], maxItems: 100 })
  ga_areas?: SeatMapGaAreaDto[];

  @ApiPropertyOptional({
    type: SeatMapModel3dDto,
    description:
      "Mô hình 3D và cách gắn khán đài với Khu; mỗi mesh, mỗi Khu gắn tối đa một lần. Lỗi: 400 INVALID_MODEL_3D",
  })
  model_3d?: SeatMapModel3dDto;
}

export class CreateSeatMapDto {
  @ApiProperty({ type: SeatMapLayoutDto })
  @IsObject()
  layout!: SeatMapLayoutDto;
}
