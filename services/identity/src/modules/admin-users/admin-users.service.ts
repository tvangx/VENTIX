import { Injectable } from "@nestjs/common";
import { ProblemException } from "@ticketing/common";
import { AccessService } from "../access/access.service";
import { IdempotencyService } from "../auth/idempotency.service";
import type { AdminUserListDto, UserLockDto } from "./admin-users.dto";
import { AdminUsersRepository } from "./admin-users.repository";

@Injectable()
export class AdminUsersService {
  constructor(
    private readonly repository: AdminUsersRepository,
    private readonly access: AccessService,
    private readonly idempotency: IdempotencyService,
  ) {}
  private async admin(userId: string) {
    if (!(await this.access.me(userId)).roles.includes("ADMIN"))
      throw new ProblemException("FORBIDDEN", 403, "Cần quyền Admin");
  }
  async list(adminId: string, query: AdminUserListDto) {
    await this.admin(adminId);
    return this.repository.list(query);
  }
  async get(adminId: string, id: string) {
    await this.admin(adminId);
    return this.repository.detail(id);
  }
  async setLocked(adminId: string, id: string, lock: boolean, dto: UserLockDto, key?: string) {
    await this.admin(adminId);
    if (adminId === id)
      throw new ProblemException(
        "CANNOT_LOCK_SELF",
        409,
        "Không thể tự khóa hoặc mở khóa tài khoản của mình",
      );
    const reason = dto.reason.trim();
    if (!reason) throw new ProblemException("VALIDATION_FAILED", 400, "Cần nhập lý do");
    return this.idempotency.run(
      `admin.user.${lock ? "lock" : "unlock"}:${adminId}:${id}`,
      key,
      { reason, version: dto.version },
      (tx) => this.repository.setLocked(tx, adminId, id, lock, reason, dto.version),
    );
  }
}
