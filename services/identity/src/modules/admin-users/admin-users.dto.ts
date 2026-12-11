import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform, Type } from "class-transformer";
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from "class-validator";

export const ADMIN_USER_ROLES = ["USER", "ORGANIZER", "STAFF", "ADMIN"] as const;
export const ADMIN_USER_STATUSES = ["ACTIVE", "LOCKED"] as const;

export class AdminUserListDto {
  @ApiPropertyOptional({
    maxLength: 254,
    description: "Tìm theo email (chứa, không phân biệt hoa thường)",
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @MaxLength(254)
  q?: string;
  @ApiPropertyOptional({ enum: ADMIN_USER_ROLES })
  @IsOptional()
  @IsIn(ADMIN_USER_ROLES)
  role?: (typeof ADMIN_USER_ROLES)[number];
  @ApiPropertyOptional({ enum: ADMIN_USER_STATUSES })
  @IsOptional()
  @IsIn(ADMIN_USER_STATUSES)
  status?: (typeof ADMIN_USER_STATUSES)[number];
  @ApiPropertyOptional({ format: "uuid" }) @IsOptional() @IsUUID() cursor?: string;
  @ApiPropertyOptional({ type: "integer", minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
}

export class UserLockDto {
  @ApiProperty({ minLength: 1, maxLength: 500 })
  @Transform(({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @MaxLength(500)
  reason!: string;
  @ApiProperty({ minimum: 0, description: "Version hiện tại của user (khóa lạc quan)" })
  @IsInt()
  @Min(0)
  version!: number;
}
