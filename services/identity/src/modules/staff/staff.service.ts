import { Injectable } from "@nestjs/common";
import { ProblemException } from "@ticketing/common";
import type { AuthUser } from "@ticketing/auth-guard";
import { Prisma } from "../../../generated/client";
import { PrismaService } from "../../db/prisma.service";
import { AccessService } from "../access/access.service";
import { recordAudit } from "../audit";

const member = (row: {
  userId: string;
  organizerId: string | null;
  createdAt: Date;
  user: { email: string };
}) => ({
  user_id: row.userId,
  email: row.user.email,
  organizer_id: row.organizerId!,
  role: "STAFF" as const,
  created_at: row.createdAt.toISOString(),
});

@Injectable()
export class StaffService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
  ) {}

  /** ADMIN, hoặc ORGANIZER của đúng organizer này (token tenant phải trùng organizerId). */
  private async authorize(caller: AuthUser, organizerId: string) {
    const me = await this.access.me(caller.userId);
    const admin = me.roles.includes("ADMIN");
    const owner = me.memberships.some(
      (m) => m.organizer_id === organizerId && m.role === "ORGANIZER",
    );
    if (!admin && (!owner || caller.organizerId !== organizerId))
      throw new ProblemException("TENANT_MISMATCH", 403, "Không có quyền với organizer này");
  }
  private async approvedOrganizer(organizerId: string) {
    const organizer = await this.prisma.organizer.findUnique({ where: { id: organizerId } });
    if (!organizer)
      throw new ProblemException("ORGANIZER_NOT_FOUND", 404, "Không tìm thấy organizer");
    if (organizer.status !== "APPROVED")
      throw new ProblemException("ORGANIZER_NOT_APPROVED", 409, "Organizer chưa được duyệt");
  }

  async list(caller: AuthUser, organizerId: string) {
    await this.authorize(caller, organizerId);
    await this.approvedOrganizer(organizerId);
    const rows = await this.prisma.userRole.findMany({
      where: { organizerId, role: { code: "STAFF" } },
      include: { user: { select: { email: true } } },
      orderBy: [{ createdAt: "asc" }, { userId: "asc" }],
    });
    return { data: rows.map(member) };
  }

  async grant(caller: AuthUser, organizerId: string, email: string) {
    await this.authorize(caller, organizerId);
    await this.approvedOrganizer(organizerId);
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { email } });
      if (!user)
        throw new ProblemException(
          "USER_NOT_FOUND",
          404,
          "Chưa có tài khoản với email này, hãy nhờ họ đăng ký trước",
        );
      if (user.status !== "ACTIVE")
        throw new ProblemException("USER_NOT_ACTIVE", 409, "Tài khoản này không khả dụng");
      const role = await tx.role.findUniqueOrThrow({ where: { code: "STAFF" } });
      // Một user chỉ giữ một dòng STAFF (PK user_id+role_id): cùng organizer thì no-op, khác organizer thì báo xung đột.
      const inserted = await tx.$executeRaw(
        Prisma.sql`INSERT INTO user_roles (user_id, role_id, organizer_id)
          VALUES (${user.id}::uuid, ${role.id}, ${organizerId}::uuid)
          ON CONFLICT (user_id, role_id) DO NOTHING`,
      );
      const row = await tx.userRole.findUniqueOrThrow({
        where: { userId_roleId: { userId: user.id, roleId: role.id } },
        include: { user: { select: { email: true } } },
      });
      if (row.organizerId !== organizerId)
        throw new ProblemException(
          "STAFF_SCOPE_CONFLICT",
          409,
          "Người này đang là nhân viên của organizer khác",
        );
      if (inserted === 1)
        await recordAudit(tx, {
          actorId: caller.userId,
          action: "STAFF_GRANTED",
          resourceType: "organizer",
          resourceId: organizerId,
          after: { user_id: user.id, role: "STAFF" },
        });
      return member(row);
    });
  }

  async revoke(caller: AuthUser, organizerId: string, userId: string): Promise<void> {
    await this.authorize(caller, organizerId);
    await this.prisma.$transaction(async (tx) => {
      const removed = await tx.userRole.deleteMany({
        where: { userId, organizerId, role: { code: "STAFF" } },
      });
      if (removed.count === 1)
        await recordAudit(tx, {
          actorId: caller.userId,
          action: "STAFF_REVOKED",
          resourceType: "organizer",
          resourceId: organizerId,
          before: { user_id: userId, role: "STAFF" },
        });
    });
  }
}
