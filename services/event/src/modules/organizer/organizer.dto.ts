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
import {
  BLOCKED_REASONS,
  MAX_ROW_SEATS,
  NUMBERING_LIMITS,
  type BlockedReason,
} from "./seat-map.rows";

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

const NUMBERING_SCHEMA = {
  oneOf: [
    { type: "string", enum: ["odd", "even"] },
    {
      type: "object",
      additionalProperties: false,
      properties: {
        start: { type: "integer", minimum: 1, maximum: NUMBERING_LIMITS.start },
        step: { type: "integer", minimum: 1, maximum: NUMBERING_LIMITS.step },
        skip: {
          type: "array",
          maxItems: NUMBERING_LIMITS.skip,
          items: { type: "integer", minimum: 1 },
        },
      },
    },
  ],
  description: "Cách đánh số ghế; mặc định bắt đầu từ 1, bước 1. Vị trí bị bỏ vẫn chiếm một số",
};

function seatPositions(description: string) {
  return {
    type: "array" as const,
    maxItems: MAX_ROW_SEATS,
    items: { type: "integer" as const, minimum: 1, maximum: MAX_ROW_SEATS },
    description,
  };
}

export class SeatMapSeatRulesDto {
  @ApiProperty({
    type: "integer",
    minimum: 1,
    maximum: MAX_ROW_SEATS,
    description: "Vị trí trong hàng tính từ 1, trái sang phải (không phải số ghế)",
  })
  index!: number;

  @ApiPropertyOptional({ type: String, enum: BLOCKED_REASONS, description: "Ghế khóa, không bán" })
  blocked?: BlockedReason;

  @ApiPropertyOptional({ maxLength: 16, description: "Nhãn riêng, ví dụ 5A" })
  label?: string;

  @ApiPropertyOptional({
    type: "array",
    minItems: 2,
    maxItems: 2,
    items: { type: "number", minimum: -10000, maximum: 10000 },
    description: "Dời ghế khi vẽ, đơn vị canvas",
  })
  offset?: number[];
}

export class SeatMapOverrideDto extends SeatMapSeatRulesDto {
  @ApiPropertyOptional({ format: "uuid", description: "Hạng vé riêng của ghế này" })
  ticket_class_id?: string;
}

export class SeatMapRowRulesDto {
  @ApiProperty({ maxLength: 16 }) label!: string;

  @ApiProperty({ minimum: 1, maximum: MAX_ROW_SEATS, description: "Số vị trí trong hàng" })
  seats!: number;

  @ApiPropertyOptional(NUMBERING_SCHEMA)
  numbering?: "odd" | "even" | { start?: number; step?: number; skip?: number[] };

  @ApiPropertyOptional(seatPositions("Chừa lối đi sau các vị trí này"))
  gaps?: number[];

  @ApiPropertyOptional(seatPositions("Vị trí không có ghế"))
  removed?: number[];
}

class SeatMapRowDto extends SeatMapRowRulesDto {
  @ApiProperty({ format: "uuid" }) ticket_class_id!: string;

  @ApiPropertyOptional({ type: [SeatMapOverrideDto], maxItems: MAX_ROW_SEATS })
  overrides?: SeatMapOverrideDto[];
}

export class SeatMapCanvasDto {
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

export type SeatMapPlacement = SeatMapBoxPlacementDto | SeatMapPolygonPlacementDto;

export function placementSchema(description?: string) {
  return {
    oneOf: [
      { $ref: getSchemaPath(SeatMapBoxPlacementDto) },
      { $ref: getSchemaPath(SeatMapPolygonPlacementDto) },
    ],
    description,
  };
}

export const POSITION_DESCRIPTION =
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

class SeatMapLayoutDto {
  @ApiPropertyOptional({
    type: SeatMapCanvasDto,
    description: "Hệ tọa độ (gốc trên-trái, y xuống); bắt buộc khi có stage hoặc position",
  })
  canvas?: SeatMapCanvasDto;

  @ApiPropertyOptional(placementSchema())
  stage?: SeatMapPlacement;

  @ApiProperty({
    type: [SeatMapZoneDto],
    maxItems: 100,
    description: "Được phép rỗng nếu có ga_areas (sự kiện toàn vé đứng)",
  })
  zones!: SeatMapZoneDto[];

  @ApiPropertyOptional({ type: [SeatMapGaAreaDto], maxItems: 100 })
  ga_areas?: SeatMapGaAreaDto[];
}

export class CreateSeatMapDto {
  @ApiProperty({ type: SeatMapLayoutDto })
  @IsObject()
  layout!: SeatMapLayoutDto;
}
