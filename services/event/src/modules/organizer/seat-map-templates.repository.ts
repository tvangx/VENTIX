import { Injectable } from "@nestjs/common";
import type { Prisma } from "../../../generated/client";
import { PrismaService } from "../../db/prisma.service";
import type { PageQuery } from "./organizer.dto";
import { after, pageQuery } from "./organizer.repository";
import { checkVersion, notFound } from "./organizer-writes";

/** Khóa tìm một mẫu: luôn kèm tenant và địa điểm chứa nó. */
export interface TemplateRef {
  organizerId: string;
  venueId: string;
  id: string;
}

@Injectable()
export class SeatMapTemplatesRepository {
  constructor(private readonly db: PrismaService) {}

  list(organizerId: string, venueId: string, query: PageQuery) {
    return this.db.venueSeatMapTemplate.findMany({
      where: { organizerId, venueId, id: after(query) },
      ...pageQuery(query),
    });
  }

  template(ref: TemplateRef) {
    return this.db.venueSeatMapTemplate.findFirst({ where: ref });
  }

  byId(tx: Prisma.TransactionClient, organizerId: string, id: string) {
    return tx.venueSeatMapTemplate.findFirst({ where: { id, organizerId } });
  }

  create(tx: Prisma.TransactionClient, data: Prisma.VenueSeatMapTemplateUncheckedCreateInput) {
    return tx.venueSeatMapTemplate.create({ data });
  }

  async update(
    tx: Prisma.TransactionClient,
    ref: TemplateRef,
    version: number,
    changes: { name?: string; layout?: Prisma.InputJsonValue },
  ) {
    await this.lockVersion(tx, ref, version);
    return tx.venueSeatMapTemplate.update({
      where: { id: ref.id, version },
      data: { ...changes, version: { increment: 1 } },
    });
  }

  async delete(tx: Prisma.TransactionClient, ref: TemplateRef, version: number) {
    await this.lockVersion(tx, ref, version);
    await tx.venueSeatMapTemplate.delete({ where: { id: ref.id, version } });
    return {};
  }

  private async lockVersion(tx: Prisma.TransactionClient, ref: TemplateRef, version: number) {
    const [row] = await tx.$queryRaw<{ version: number }[]>`
      SELECT version FROM venue_seat_map_templates
      WHERE id = ${ref.id}::uuid AND venue_id = ${ref.venueId}::uuid
        AND organizer_id = ${ref.organizerId}::uuid
      FOR UPDATE
    `;
    if (!row) throw notFound();
    checkVersion(row.version, version);
  }
}
