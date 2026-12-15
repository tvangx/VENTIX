import { Inject, Injectable } from "@nestjs/common";
import type { AuthUser } from "@ticketing/auth-guard";
import { ProblemException } from "@ticketing/common";
import { z } from "zod";
import { Prisma } from "../../../generated/client";
import { ENV } from "../../app.tokens";
import { StaffGatesClient } from "../../clients/staff-gates.client";
import type { Env } from "../../config/env.schema";
import { PrismaService } from "../../db/prisma.service";
import { publicAssetUrl, thumbnailKeyFor } from "../images/image-file";
import { parsePickupCode, pickupQr } from "./pickup-code";

const withItems = {
  items: { include: { sku: { include: { product: true } } }, orderBy: { skuId: "asc" } },
} satisfies Prisma.PickupInclude;
type PickupRow = Prisma.PickupGetPayload<{ include: typeof withItems }>;

/** Người đứng quầy: tenant lấy từ token; `authorization` để hỏi phân công khi là nhân viên. */
export interface Desk {
  user: AuthUser;
  organizerId: string;
  authorization: string;
}

@Injectable()
export class PickupsService {
  constructor(
    private readonly db: PrismaService,
    private readonly gates: StaffGatesClient,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async listMine(userId: string, query: { limit: number; cursor?: string; order_id?: string }) {
    const rows = await this.db.pickup.findMany({
      where: { userId, orderId: query.order_id },
      include: withItems,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      take: query.limit + 1,
    });
    const items = rows.slice(0, query.limit);
    return {
      items: items.map((row) => ({
        ...this.view(row),
        code: row.code,
        qr_payload: pickupQr(row.code),
      })),
      next_cursor: rows.length > query.limit ? (items[items.length - 1]?.id ?? null) : null,
    };
  }

  async lookup(desk: Desk, text: string) {
    return this.view(await this.find(desk, text));
  }

  /** Phát cả đơn đúng một lần, kể cả khi hai quầy cùng bấm. */
  async handOver(desk: Desk, text: string, key: string | undefined) {
    const handoverKey = z.string().uuid().safeParse(key);
    if (!handoverKey.success) {
      throw new ProblemException("INVALID_IDEMPOTENCY_KEY", 400, "Idempotency-Key phải là UUID");
    }
    const found = await this.find(desk, text);
    const { count } = await this.db.pickup.updateMany({
      where: { id: found.id, status: "PENDING" },
      data: {
        status: "PICKED_UP",
        pickedUpAt: new Date(),
        pickedUpBy: desk.user.userId,
        handoverKey: handoverKey.data,
      },
    });
    const row = await this.db.pickup.findUniqueOrThrow({
      where: { id: found.id },
      include: withItems,
    });
    const replay =
      row.handoverKey === handoverKey.data.toLowerCase() && row.pickedUpBy === desk.user.userId;
    if (count === 1 || replay) return this.view(row);
    if (row.status === "CANCELLED") {
      throw new ProblemException("PICKUP_CANCELLED", 409, "Đơn đã hoàn tiền, không phát hàng");
    }
    throw new ProblemException("ALREADY_PICKED_UP", 409, "Đơn này đã được phát hàng");
  }

  private async find(desk: Desk, text: string): Promise<PickupRow> {
    const code = parsePickupCode(text);
    const row =
      code &&
      (await this.db.pickup.findFirst({
        where: { code, organizerId: desk.organizerId },
        include: withItems,
      }));
    if (!row) {
      throw new ProblemException("PICKUP_NOT_FOUND", 404, "Không tìm thấy đơn merch có mã này");
    }
    if (!desk.user.roles.includes("ORGANIZER")) {
      await this.gates.assertAssigned(row.eventId, desk.authorization);
    }
    return row;
  }

  private view(row: PickupRow) {
    return {
      id: row.id,
      order_id: row.orderId,
      event_id: row.eventId,
      status: row.status,
      picked_up_at: row.pickedUpAt?.toISOString() ?? null,
      created_at: row.createdAt.toISOString(),
      items: row.items.map(({ sku, skuId, quantity }) => ({
        sku_id: skuId,
        product_name: sku.product.name,
        attributes: sku.attributes as Record<string, string>,
        thumbnail_url: publicAssetUrl(
          this.env.PUBLIC_ASSET_BASE_URL,
          thumbnailKeyFor(sku.product.imageKey),
        ),
        quantity,
      })),
    };
  }
}
