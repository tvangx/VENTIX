import { Body, Controller, HttpCode, Post, UseGuards } from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import { Public } from "@ticketing/auth-guard";
import { ProblemException } from "@ticketing/common";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsInt,
  IsOptional,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from "class-validator";
import { PrismaService } from "../../db/prisma.service";
import { MAX_DB_INT } from "../catalog/catalog.dto";
import { InternalKeyGuard } from "./internal-key.guard";

class QuoteItemDto {
  @IsUUID()
  sku_id!: string;

  @IsInt()
  @Min(1)
  @Max(MAX_DB_INT)
  quantity!: number;
}

class CreateQuoteDto {
  @IsUUID()
  event_id!: string;

  // Dùng cho combo (V-406).
  @IsOptional()
  @IsArray()
  @IsUUID(undefined, { each: true })
  ticket_class_ids?: string[];

  @IsArray()
  @ArrayMaxSize(1000)
  @ArrayUnique((item: QuoteItemDto) => item.sku_id)
  @ValidateNested({ each: true })
  @Type(() => QuoteItemDto)
  merch_items!: QuoteItemDto[];

  @IsOptional()
  @IsArray()
  combo_items?: object[];
}

/** Booking xin giá merch khi tạo đơn (docs/api/internal/merch-quotes.yaml). Không giữ hàng. */
@ApiExcludeController()
@Public()
@UseGuards(InternalKeyGuard)
@Controller("internal/quotes")
export class QuotesController {
  constructor(private readonly db: PrismaService) {}

  @Post()
  @HttpCode(200)
  async create(@Body() dto: CreateQuoteDto) {
    if (dto.combo_items?.length) {
      throw new ProblemException("COMBO_NOT_SUPPORTED", 422, "Chưa hỗ trợ báo giá combo");
    }
    const skus = await this.db.sku.findMany({
      where: {
        id: { in: dto.merch_items.map((item) => item.sku_id) },
        product: { status: "ACTIVE" },
      },
      select: { id: true, priceVnd: true, product: { select: { eventId: true } } },
    });
    const byId = new Map(skus.map((sku) => [sku.id, sku]));
    const lines = dto.merch_items.map(({ sku_id, quantity }) => {
      const sku = byId.get(sku_id.toLowerCase());
      if (!sku) {
        throw new ProblemException("SKU_NOT_FOUND", 404, "SKU không tồn tại hoặc đã ngừng bán");
      }
      if (sku.product.eventId !== dto.event_id.toLowerCase()) {
        throw new ProblemException("SKU_NOT_FOR_EVENT", 409, "SKU không thuộc sự kiện này");
      }
      return { sku_id: sku.id, quantity, unit_price_vnd: Number(sku.priceVnd) };
    });
    return {
      lines,
      merch_amount_vnd: lines.reduce((sum, line) => sum + line.quantity * line.unit_price_vnd, 0),
      discount_vnd: 0,
    };
  }
}
