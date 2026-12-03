import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiProperty, ApiTags } from "@nestjs/swagger";
import { Public, Roles } from "@ticketing/auth-guard";
import { ProblemException } from "@ticketing/common";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsInt,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from "class-validator";
import type { Combo, ComboItem } from "../../../generated/client";
import { PrismaService } from "../../db/prisma.service";
import {
  ApiOrganizerDelete,
  ApiOrganizerErrors,
  ApiOrganizerWrite,
  OrganizerId,
} from "../catalog/organizer-http";
import { OrganizerWrites, notFound } from "../catalog/organizer-writes";

const MAX_ITEMS = 20;

class ComboQuery {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  event_id!: string;
}

class ComboItemDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  sku_id!: string;

  @ApiProperty({ minimum: 1, maximum: 100 })
  @IsInt()
  @Min(1)
  @Max(100)
  quantity!: number;
}

class CreateComboDto extends ComboQuery {
  @ApiProperty({ format: "uuid", description: "Đơn phải có hạng vé này" })
  @IsUUID()
  ticket_class_id!: string;

  @ApiProperty({ maxLength: 255 })
  @IsString()
  @Matches(/\S/)
  @MaxLength(255)
  name!: string;

  @ApiProperty({ minimum: 1, maximum: 100, description: "Chỉ giảm trên merch, không giảm vé" })
  @IsInt()
  @Min(1)
  @Max(100)
  discount_pct!: number;

  @ApiProperty({ type: [ComboItemDto], minItems: 1, maxItems: MAX_ITEMS })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_ITEMS)
  @ArrayUnique((item: ComboItemDto) => item.sku_id)
  @ValidateNested({ each: true })
  @Type(() => ComboItemDto)
  items!: ComboItemDto[];
}

class ComboResponse {
  @ApiProperty({ format: "uuid" }) id!: string;
  @ApiProperty({ format: "uuid" }) ticket_class_id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ type: "integer" }) discount_pct!: number;
  @ApiProperty({ type: [ComboItemDto] }) items!: ComboItemDto[];
}

class ComboList {
  @ApiProperty({ type: [ComboResponse] }) items!: ComboResponse[];
}

const newestFirst = { include: { items: true }, orderBy: { createdAt: "desc" } } as const;

function comboResponse(row: Combo & { items: ComboItem[] }) {
  return {
    id: row.id,
    ticket_class_id: row.ticketClassId,
    name: row.name,
    discount_pct: row.discountPct,
    items: row.items.map((item) => ({ sku_id: item.skuId, quantity: item.quantity })),
  };
}

@ApiTags("public-merch")
@Public()
@Controller("combos")
export class PublicCombosController {
  constructor(private readonly db: PrismaService) {}

  @Get()
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Combo vé và merch đang bán của một sự kiện" })
  @ApiOkResponse({ type: ComboList })
  async list(@Query() query: ComboQuery): Promise<ComboList> {
    const rows = await this.db.combo.findMany({
      where: {
        eventId: query.event_id,
        items: { every: { sku: { product: { status: "ACTIVE" } } } },
      },
      ...newestFirst,
    });
    return { items: rows.map(comboResponse) };
  }
}

/** Combo thuộc Organizer sở hữu các SKU trong combo. */
@ApiTags("organizer-merch-combos")
@ApiBearerAuth()
@ApiOrganizerErrors()
@Roles("ORGANIZER")
@Controller("organizer/combos")
export class CombosController {
  constructor(
    private readonly db: PrismaService,
    private readonly writes: OrganizerWrites,
  ) {}

  @Get()
  @ApiOkResponse({ type: ComboList })
  async list(@OrganizerId() organizerId: string, @Query() query: ComboQuery): Promise<ComboList> {
    const rows = await this.db.combo.findMany({
      where: { eventId: query.event_id, items: { some: { sku: { product: { organizerId } } } } },
      ...newestFirst,
    });
    return { items: rows.map(comboResponse) };
  }

  @Post()
  @ApiOperation({ summary: "Tạo combo: mua hạng vé này thì các món trong combo được giảm giá" })
  @ApiOrganizerWrite(201, ComboResponse)
  create(
    @OrganizerId() organizerId: string,
    @Body() dto: CreateComboDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.writes.run(organizerId, key, "POST combos", dto, async (tx) => {
      const owned = await tx.sku.count({
        where: {
          id: { in: dto.items.map((item) => item.sku_id) },
          product: { organizerId, eventId: dto.event_id },
        },
      });
      if (owned !== dto.items.length) {
        throw new ProblemException("INVALID_SKU", 400, "SKU không thuộc sự kiện này");
      }
      const row = await tx.combo.create({
        data: {
          eventId: dto.event_id,
          ticketClassId: dto.ticket_class_id,
          name: dto.name,
          discountPct: dto.discount_pct,
          items: {
            create: dto.items.map((item) => ({ skuId: item.sku_id, quantity: item.quantity })),
          },
        },
        include: { items: true },
      });
      return comboResponse(row);
    });
  }

  @Delete(":id")
  @HttpCode(204)
  @ApiOrganizerDelete()
  async remove(
    @OrganizerId() organizerId: string,
    @Param("id", new ParseUUIDPipe()) id: string,
    @Headers("idempotency-key") key?: string,
  ): Promise<void> {
    await this.writes.run(organizerId, key, `DELETE combos/${id}`, {}, async (tx) => {
      const { count } = await tx.combo.deleteMany({
        where: { id, items: { some: { sku: { product: { organizerId } } } } },
      });
      if (count === 0) throw notFound();
      return {};
    });
  }
}
