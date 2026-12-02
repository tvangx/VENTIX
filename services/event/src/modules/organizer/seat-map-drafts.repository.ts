import { Injectable } from "@nestjs/common";
import type { Prisma } from "../../../generated/client";
import { PrismaService } from "../../db/prisma.service";

@Injectable()
export class SeatMapDraftsRepository {
  constructor(private readonly db: PrismaService) {}

  /** Số bản nháp của Organizer từ `since`; gọi trong transaction đã giữ khóa của Organizer. */
  countSince(tx: Prisma.TransactionClient, organizerId: string, since: Date) {
    return tx.seatMapDraft.count({ where: { organizerId, createdAt: { gte: since } } });
  }

  lockOrganizer(tx: Prisma.TransactionClient, organizerId: string) {
    return tx.$queryRaw`
      SELECT pg_advisory_xact_lock(hashtextextended(${"seat-map-draft:" + organizerId}, 0))::text
    `;
  }

  create(tx: Prisma.TransactionClient, organizerId: string, eventId: string) {
    return tx.seatMapDraft.create({ data: { organizerId, eventId } });
  }

  find(organizerId: string, eventId: string, id: string) {
    return this.db.seatMapDraft.findFirst({ where: { id, eventId, organizerId } });
  }

  /** Chỉ chuyển từ PENDING: kết quả đến muộn không ghi đè bản nháp đã hết hạn hoặc đã xong. */
  async complete(id: string, layout: Prisma.InputJsonValue, confidence: Prisma.InputJsonValue) {
    const done = await this.db.seatMapDraft.updateMany({
      where: { id, status: "PENDING" },
      data: { status: "READY", layout, confidence },
    });
    return done.count === 1;
  }

  async fail(id: string, errorCode: string) {
    const done = await this.db.seatMapDraft.updateMany({
      where: { id, status: "PENDING" },
      data: { status: "FAILED", errorCode },
    });
    return done.count === 1;
  }

  /** Bản nháp PENDING tạo trước `before` được coi là hết thời gian chờ. */
  expire(id: string, before: Date) {
    return this.db.seatMapDraft.updateMany({
      where: { id, status: "PENDING", createdAt: { lt: before } },
      data: { status: "FAILED", errorCode: "RECOGNITION_TIMEOUT" },
    });
  }
}
