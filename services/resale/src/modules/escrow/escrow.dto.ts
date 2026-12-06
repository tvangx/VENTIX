import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
  MinLength,
} from "class-validator";

export class OpenDisputeRequest {
  @ApiProperty({ minLength: 1, maxLength: 1000 })
  @IsString()
  @Length(1, 1000)
  reason!: string;
}

export class ResolveDisputeRequest {
  @ApiProperty({
    enum: ["RELEASE", "REFUND"],
    description:
      "RELEASE: giải ngân cho người bán. REFUND: hoàn tiền cho người mua; vé bị thu hồi khi Payment hoàn tất (không trả lại người bán)",
  })
  @IsEnum(["RELEASE", "REFUND"])
  decision!: "RELEASE" | "REFUND";

  @ApiProperty({ minLength: 1, maxLength: 1000 })
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  resolution!: string;
}

export class DisputeQuery {
  @ApiProperty({ required: false, enum: ["OPEN", "RESOLVED"] })
  @IsOptional()
  @IsEnum(["OPEN", "RESOLVED"])
  status?: "OPEN" | "RESOLVED";

  @ApiProperty({ required: false, format: "uuid" })
  @IsOptional()
  @IsUUID()
  cursor?: string;

  @ApiProperty({ required: false, minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;
}

export class DisputeView {
  @ApiProperty({ format: "uuid" }) id!: string;
  @ApiProperty({ format: "uuid" }) resale_order_id!: string;
  @ApiProperty({ format: "uuid" }) opened_by!: string;
  @ApiProperty() reason!: string;
  @ApiProperty({ enum: ["OPEN", "RESOLVED"] }) status!: "OPEN" | "RESOLVED";
  @ApiProperty({ enum: ["RELEASE", "REFUND"], nullable: true, type: String }) decision!:
    string | null;
  @ApiProperty({ nullable: true, type: String }) resolution!: string | null;
  @ApiProperty() version!: number;
}

export class DisputePage {
  @ApiProperty({ type: [DisputeView] }) items!: DisputeView[];
  @ApiProperty({ type: String, format: "uuid", nullable: true }) next_cursor!: string | null;
}

export interface DisputeRow extends DisputeView {
  request_key: string;
}
