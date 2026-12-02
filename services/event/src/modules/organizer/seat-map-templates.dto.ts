import { ApiProperty, ApiPropertyOptional, IntersectionType, PartialType } from "@nestjs/swagger";
import { IsObject, IsString, IsUUID, Matches, MaxLength } from "class-validator";
import {
  placementSchema,
  POSITION_DESCRIPTION,
  SeatMapCanvasDto,
  SeatMapRowRulesDto,
  SeatMapSeatRulesDto,
  VersionDto,
  type SeatMapPlacement,
} from "./organizer.dto";
import { MAX_ROW_SEATS } from "./seat-map.rows";
import { MAX_TIER_LENGTH } from "./seat-map.template";

const TIER = {
  maxLength: MAX_TIER_LENGTH,
  description: "Nhãn hạng tự đặt, ghép sang hạng vé khi tạo sơ đồ cho sự kiện",
};

class SeatMapTemplateOverrideDto extends SeatMapSeatRulesDto {
  @ApiPropertyOptional(TIER) tier?: string;
}

class SeatMapTemplateRowDto extends SeatMapRowRulesDto {
  @ApiProperty(TIER) tier!: string;

  @ApiPropertyOptional({ type: [SeatMapTemplateOverrideDto], maxItems: MAX_ROW_SEATS })
  overrides?: SeatMapTemplateOverrideDto[];
}

class SeatMapTemplateBlockDto {
  @ApiProperty({ maxLength: 128 }) name!: string;
  @ApiProperty({ type: [SeatMapTemplateRowDto] }) rows!: SeatMapTemplateRowDto[];

  @ApiPropertyOptional(placementSchema(POSITION_DESCRIPTION))
  position?: SeatMapPlacement;
}

class SeatMapTemplateZoneDto {
  @ApiProperty({ maxLength: 128 }) name!: string;
  @ApiProperty({ type: [SeatMapTemplateBlockDto] }) blocks!: SeatMapTemplateBlockDto[];
}

class SeatMapTemplateGaAreaDto {
  @ApiProperty({ maxLength: 128 }) name!: string;

  @ApiProperty({ ...TIER, description: "Mỗi tier chỉ gắn một khu đứng, không dùng cho ghế ngồi" })
  tier!: string;

  @ApiPropertyOptional(placementSchema(POSITION_DESCRIPTION))
  position?: SeatMapPlacement;
}

class SeatMapTemplateLayoutDto {
  @ApiPropertyOptional({
    type: SeatMapCanvasDto,
    description: "Hệ tọa độ (gốc trên-trái, y xuống); bắt buộc khi có stage hoặc position",
  })
  canvas?: SeatMapCanvasDto;

  @ApiPropertyOptional(placementSchema())
  stage?: SeatMapPlacement;

  @ApiProperty({
    type: [SeatMapTemplateZoneDto],
    maxItems: 100,
    description: "Được phép rỗng nếu có ga_areas",
  })
  zones!: SeatMapTemplateZoneDto[];

  @ApiPropertyOptional({ type: [SeatMapTemplateGaAreaDto], maxItems: 100 })
  ga_areas?: SeatMapTemplateGaAreaDto[];
}

export class CreateSeatMapTemplateDto {
  @ApiProperty({ maxLength: 128, description: "Duy nhất trong một địa điểm" })
  @IsString()
  @Matches(/\S/)
  @MaxLength(128)
  name!: string;

  @ApiProperty({ type: SeatMapTemplateLayoutDto })
  @IsObject()
  layout!: SeatMapTemplateLayoutDto;
}

export class UpdateSeatMapTemplateDto extends IntersectionType(
  PartialType(CreateSeatMapTemplateDto, { skipNullProperties: false }),
  VersionDto,
) {}

export class CreateSeatMapFromTemplateDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  template_id!: string;

  @ApiProperty({
    type: "object",
    additionalProperties: { type: "string", format: "uuid" },
    description: "Ghép mọi tier của mẫu sang ticket_class_id của sự kiện, không thừa không thiếu",
    example: { T1: "00000000-0000-4000-8000-000000000001" },
  })
  @IsObject()
  tier_mapping!: Record<string, string>;
}
