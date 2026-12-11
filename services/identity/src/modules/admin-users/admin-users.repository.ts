import { Injectable } from "@nestjs/common";
import { ProblemException } from "@ticketing/common";
import { Prisma } from "../../../generated/client";
import { PrismaService } from "../../db/prisma.service";
import { recordAudit } from "../audit";
import type { AdminUserListDto } from "./admin-users.dto";

const userInclude = {
  userRoles: { include: { role: true } },
  oauthAccounts: { select: { provider: true } },
} satisfies Prisma.UserInclude;
type UserRow = Prisma.UserGetPayload<{ include: typeof userInclude }>;

export const adminUserResponse = (row: UserRow) => ({
  id: row.id,
  email: row.email,
  roles: row.userRoles.filter((r) => !r.organizerId).map((r) => r.role.code),
  memberships: row.userRoles
    .filter((r) => r.organizerId)
    .map((r) => ({ organizer_id: r.organizerId!, role: r.role.code })),
  status: row.status,
  providers: [
    ...(row.passwordHash ? ["password"] : []),
    ...(row.oauthAccounts.some((a) => a.provider === "google") ? ["google"] : []),
  ],
  created_at: row.createdAt.toISOString(),
  last_login_at: row.lastLoginAt?.toISOString() ?? null,
  version: row.version,
});

@Injectable()
export class AdminUsersRepository {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: AdminUserListDto) {
    const where: Prisma.UserWhereInput = {
      ...(query.q
        ? { email: { contains: query.q.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" } }
        : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.role ? { userRoles: { some: { role: { code: query.role } } } } : {}),
    };
    const rows = await this.prisma.user.findMany({
      where,
      include: userInclude,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: query.limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const data = rows.slice(0, query.limit);
    return {
      data: data.map(adminUserResponse),
      next_cursor: rows.length > query.limit ? data.at(-1)!.id : null,
    };
  }

  async detail(id: string) {
    const row = await this.prisma.user.findUnique({
      where: { id },
      include: {
        ...userInclude,
        kycProfile: { select: { verifiedAt: true } },
        organizers: {
          select: { id: true, companyName: true, status: true },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        },
      },
    });
    if (!row) throw new ProblemException("USER_NOT_FOUND", 404, "Không tìm thấy người dùng");
    const activeSessions = await this.prisma.refreshToken.count({
      where: { userId: id, revokedAt: null, expiresAt: { gt: new Date() } },
    });
    return {
      ...adminUserResponse(row),
      kyc_status: row.kycProfile?.verifiedAt ? "VERIFIED" : "NONE",
      active_sessions: activeSessions,
      organizer_applications: row.organizers.map((o) => ({
        id: o.id,
        company_name: o.companyName,
        status: o.status,
      })),
      locked_at: row.lockedAt?.toISOString() ?? null,
      lock_reason: row.lockReason,
    };
  }

  /**
   * Khóa/mở khóa trong một transaction: khóa hàng, cập nhật có điều kiện theo version,
   * thu hồi refresh token và ghi audit qua Outbox. Đã ở trạng thái đích thì không đổi gì (idempotent).
   */
  async setLocked(
    tx: Prisma.TransactionClient,
    adminId: string,
    id: string,
    lock: boolean,
    reason: string,
    version: number,
  ) {
    {
      await tx.$queryRaw`SELECT id FROM users WHERE id=${id}::uuid FOR UPDATE`;
      const row = await tx.user.findUnique({ where: { id } });
      if (!row) throw new ProblemException("USER_NOT_FOUND", 404, "Không tìm thấy người dùng");
      const target = lock ? "LOCKED" : "ACTIVE";
      if (row.status === target) return this.reload(tx, id);
      if (row.status !== (lock ? "ACTIVE" : "LOCKED"))
        throw new ProblemException(
          "USER_STATE_CONFLICT",
          409,
          "Tài khoản đang ở trạng thái không thể thay đổi bằng thao tác này",
        );
      if (row.version !== version)
        throw new ProblemException(
          "USER_VERSION_CONFLICT",
          409,
          "Người dùng đã được cập nhật bởi thao tác khác, hãy tải lại",
        );
      const updated = await tx.user.updateMany({
        where: { id, status: row.status, version },
        data: lock
          ? {
              status: "LOCKED",
              lockedAt: new Date(),
              lockedBy: adminId,
              lockReason: reason,
              version: { increment: 1 },
            }
          : {
              status: "ACTIVE",
              lockedAt: null,
              lockedBy: null,
              lockReason: null,
              version: { increment: 1 },
            },
      });
      if (updated.count !== 1)
        throw new ProblemException("USER_VERSION_CONFLICT", 409, "Người dùng đã thay đổi");
      if (lock)
        await tx.refreshToken.updateMany({
          where: { userId: id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      await recordAudit(tx, {
        actorId: adminId,
        action: lock ? "USER_LOCKED" : "USER_UNLOCKED",
        resourceType: "user",
        resourceId: id,
        before: { status: row.status },
        after: { status: target, reason },
      });
      return this.reload(tx, id);
    }
  }

  private async reload(tx: Prisma.TransactionClient, id: string) {
    return adminUserResponse(
      await tx.user.findUniqueOrThrow({ where: { id }, include: userInclude }),
    );
  }
}
