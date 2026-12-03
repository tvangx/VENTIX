import { createHash } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { ProblemException } from "@ticketing/common";
import { z } from "zod";
import { Prisma } from "../../../generated/client";
import { PrismaService } from "../../db/prisma.service";

export function notFound() {
  return new ProblemException("NOT_FOUND", 404, "Không tìm thấy tài nguyên trong tenant");
}

export function versionConflict() {
  return new ProblemException("VERSION_CONFLICT", 409, "Phiên bản tài nguyên đã thay đổi");
}

/** JSON với khóa đã sắp xếp: thứ tự thuộc tính client gửi không làm đổi fingerprint. */
function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    item !== null && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
      : item,
  );
}

/** Chạy một thao tác ghi đúng một lần cho mỗi (Organizer, Idempotency-Key). */
@Injectable()
export class OrganizerWrites {
  constructor(private readonly db: PrismaService) {}

  async run(
    organizerId: string,
    key: string | undefined,
    operation: string,
    payload: object,
    write: (tx: Prisma.TransactionClient) => Promise<Prisma.InputJsonObject>,
  ): Promise<Prisma.JsonValue | Prisma.InputJsonObject> {
    const parsed = z.string().uuid().safeParse(key);
    if (!parsed.success) {
      throw new ProblemException("INVALID_IDEMPOTENCY_KEY", 400, "Idempotency-Key phải là UUID");
    }
    const safeKey = parsed.data.toLowerCase();
    const requestHash = createHash("sha256")
      .update(stableJson([operation, payload]))
      .digest("hex");

    try {
      return await this.db.$transaction(
        async (tx) => {
          // Khóa tới khi commit/rollback để hai request cùng key không cùng ghi.
          await tx.$queryRaw`
            SELECT pg_advisory_xact_lock(hashtextextended(${organizerId + safeKey}, 0))::text
          `;
          const previous = await tx.idempotencyRecord.findUnique({
            where: { organizerId_key: { organizerId, key: safeKey } },
          });
          if (previous) {
            if (previous.requestHash !== requestHash) {
              throw new ProblemException(
                "IDEMPOTENCY_KEY_REUSED",
                409,
                "Key đã dùng với yêu cầu khác",
              );
            }
            return previous.response;
          }
          const response = await write(tx);
          await tx.idempotencyRecord.create({
            data: { organizerId, key: safeKey, requestHash, response },
          });
          return response;
        },
        { timeout: 15000, maxWait: 5000 },
      );
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === "P2025") throw notFound();
        if (error.code === "P2002") {
          throw new ProblemException("RESOURCE_CONFLICT", 409, "Tài nguyên trùng lặp");
        }
        if (error.code === "P2003") {
          throw new ProblemException("RESOURCE_IN_USE", 409, "Tài nguyên đang được sử dụng");
        }
      }
      throw error;
    }
  }
}
