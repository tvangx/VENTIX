import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsInt, IsOptional, IsUUID, Max, Min } from "class-validator";

export class QuoteRequest {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  ticket_id!: string;

  @ApiProperty({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  ask_price_vnd!: number;
}

export class ListingQuery {
  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional()
  @IsUUID()
  cursor?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;
}

export class ListingSearchQuery extends ListingQuery {
  @ApiPropertyOptional({ format: "uuid" }) @IsOptional() @IsUUID() event_id?: string;
  @ApiPropertyOptional({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  min_price_vnd?: number;
  @ApiPropertyOptional({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  max_price_vnd?: number;
}

export class QuoteResponse {
  @ApiProperty({ format: "uuid" }) ticket_id!: string;
  @ApiProperty({ format: "uuid" }) event_id!: string;
  @ApiProperty({ example: "100000" }) original_price_vnd!: string;
  @ApiProperty({ example: "120000" }) ask_price_vnd!: string;
  @ApiProperty({ example: "120000" }) maximum_price_vnd!: string;
  @ApiProperty({ example: 120 }) max_percent!: number;
}

export class ListingView {
  @ApiProperty({ format: "uuid" }) id!: string;
  @ApiProperty({ format: "uuid" }) ticket_id!: string;
  @ApiProperty({ format: "uuid" }) event_id!: string;
  @ApiProperty() original_price_vnd!: string;
  @ApiProperty() ask_price_vnd!: string;
  @ApiProperty() max_percent!: number;
  @ApiProperty({ enum: ["ACTIVE", "SOLD", "CANCELLED", "EXPIRED"] }) status!: string;
  @ApiProperty({
    enum: ["TICKET_SEAT", "TICKET_GA"],
    nullable: true,
    description: "Loại vé lúc niêm yết; null với listing tạo trước S-405",
  })
  item_type!: string | null;
  @ApiProperty({
    type: String,
    format: "uuid",
    nullable: true,
    description:
      "TICKET_SEAT: seat_id; TICKET_GA: ticket_class_id. Dùng để tra hạng vé/khu qua API công khai của event-service",
  })
  ref_id!: string | null;
  @ApiProperty({
    type: String,
    format: "uuid",
    nullable: true,
    description: "seat_id của ghế (chỉ TICKET_SEAT); tra số ghế qua GET /v1/events/{id}/seats",
  })
  seat_id!: string | null;
  @ApiProperty() version!: number;
}

export class ListingPage {
  @ApiProperty({ type: [ListingView] }) items!: ListingView[];
  @ApiProperty({ type: String, format: "uuid", nullable: true }) next_cursor!: string | null;
}
