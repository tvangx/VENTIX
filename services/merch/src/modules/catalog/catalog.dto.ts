import {
  ApiProperty,
  ApiPropertyOptional,
  IntersectionType,
  OmitType,
  PartialType,
} from "@nestjs/swagger";
import { Transform } from "class-transformer";
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  NotEquals,
  Validate,
  ValidateIf,
  ValidatorConstraint,
  type ValidatorConstraintInterface,
} from "class-validator";

export const MAX_DB_INT = 2147483647;
export const PRODUCT_STATUSES = ["ACTIVE", "INACTIVE"] as const;
export const ADJUSTMENT_REASONS = ["RESTOCK", "CORRECTION", "DAMAGED"] as const;
const MAX_ATTRIBUTES = 10;

function queryInteger(value: unknown) {
  return typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
}

@ValidatorConstraint({ name: "skuAttributes" })
class SkuAttributes implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
    const entries = Object.entries(value);
    return (
      entries.length <= MAX_ATTRIBUTES &&
      entries.every(
        ([name, text]) =>
          /\S/.test(name) &&
          name.length <= 32 &&
          typeof text === "string" &&
          /\S/.test(text) &&
          text.length <= 64,
      )
    );
  }

  defaultMessage(): string {
    return `attributes phải là tối đa ${MAX_ATTRIBUTES} cặp chuỗi (tên ≤ 32, giá trị ≤ 64 ký tự)`;
  }
}

export class PageQuery {
  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional()
  @IsUUID()
  cursor?: string;

  @ApiPropertyOptional({ type: "integer", default: 20, minimum: 1, maximum: 100 })
  @Transform(({ value }) => queryInteger(value))
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
}

export class ProductQuery extends PageQuery {
  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional()
  @IsUUID()
  event_id?: string;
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

export class CreateProductDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  event_id!: string;

  @ApiProperty({ format: "uuid" })
  @IsUUID()
  category_id!: string;

  @ApiProperty({ maxLength: 255 })
  @IsString()
  @Matches(/\S/)
  @MaxLength(255)
  name!: string;

  @ApiPropertyOptional({ maxLength: 5000, default: "" })
  @ValidateIf((_dto, value) => value !== undefined)
  @IsString()
  @MaxLength(5000)
  description?: string;

  @ApiPropertyOptional({ enum: PRODUCT_STATUSES, default: "ACTIVE" })
  @ValidateIf((_dto, value) => value !== undefined)
  @IsIn(PRODUCT_STATUSES)
  status?: (typeof PRODUCT_STATUSES)[number];
}

// event_id cố định sau khi tạo: đổi sự kiện sẽ làm lệch đơn và combo đã tham chiếu SKU.
export class UpdateProductDto extends IntersectionType(
  PartialType(OmitType(CreateProductDto, ["event_id"]), { skipNullProperties: false }),
  VersionDto,
) {}

export class SkuFieldsDto {
  @ApiProperty({ maxLength: 64, pattern: "^[A-Z0-9]+(-[A-Z0-9]+)*$", example: "TEE-BLACK-M" })
  @IsString()
  @MaxLength(64)
  @Matches(/^[A-Z0-9]+(-[A-Z0-9]+)*$/)
  sku_code!: string;

  @ApiProperty({
    type: "object",
    additionalProperties: { type: "string" },
    example: { size: "M", color: "black" },
  })
  @Validate(SkuAttributes)
  attributes!: Record<string, string>;

  @ApiProperty({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  price_vnd!: number;

  @ApiProperty({ minimum: 0, maximum: MAX_DB_INT })
  @IsInt()
  @Min(0)
  @Max(MAX_DB_INT)
  low_stock_threshold!: number;
}

export class CreateSkuDto extends SkuFieldsDto {
  @ApiProperty({ minimum: 0, maximum: MAX_DB_INT, description: "Tồn kho ban đầu" })
  @IsInt()
  @Min(0)
  @Max(MAX_DB_INT)
  on_hand!: number;
}

// Tồn kho không sửa trực tiếp: chỉ đổi qua stock-adjustments để luôn có dòng trong sổ biến động.
export class UpdateSkuDto extends IntersectionType(
  PartialType(SkuFieldsDto, { skipNullProperties: false }),
  VersionDto,
) {}

export class AdjustStockDto {
  @ApiProperty({
    minimum: -MAX_DB_INT,
    maximum: MAX_DB_INT,
    description: "Số thêm (dương) hoặc bớt (âm), khác 0",
  })
  @IsInt()
  @Min(-MAX_DB_INT)
  @Max(MAX_DB_INT)
  @NotEquals(0)
  delta!: number;

  @ApiProperty({ enum: ADJUSTMENT_REASONS })
  @IsIn(ADJUSTMENT_REASONS)
  reason!: (typeof ADJUSTMENT_REASONS)[number];
}
