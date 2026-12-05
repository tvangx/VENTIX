import { Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { AuthUser } from "@ticketing/auth-guard";
import { ProblemException } from "@ticketing/common";
import { SqlExecutor } from "@ticketing/outbox-inbox";
import { digest } from "../audit/canonical";
import { FinanceRepository } from "../finance.repository";

const IDEMPOTENCY_KEY_RE = /^[\x21-\x7e]{1,200}$/;

/**
 * T-406: Idempotency-Key cho mọi POST tạo/chuyển trạng thái trong finance-service.
 * Khóa advisory theo (scope, key) luôn lấy đầu tiên theo thứ tự khóa ADR-0022.
 */
@Injectable()
export class FinanceIdempotencyService {
  constructor(private readonly repo: FinanceRepository) {}

  validateKey(key: string | undefined): string {
    if (!key || !IDEMPOTENCY_KEY_RE.test(key)) {
      throw new ProblemException(
        "INVALID_IDEMPOTENCY_KEY",
        400,
        "Header Idempotency-Key bắt buộc, gồm 1–200 ký tự ASCII hiển thị",
      );
    }
    return key;
  }

  async execute<T>(
    scope: string,
    rawKey: string | undefined,
    user: AuthUser,
    input: unknown,
    perform: (exec: SqlExecutor) => Promise<T>,
  ): Promise<T> {
    const key = this.validateKey(rawKey);
    const requestHash = digest({
      userId: user.userId,
      organizerId: user.organizerId ?? null,
      scope,
      input,
    });
    return this.repo.db.transaction(async (exec) => {
      await exec.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 406))", [
        `finance:idem:${scope}:${key}`,
      ]);
      const [existing] = await exec.query<{ request_hash: string; response: T }>(
        "SELECT request_hash, response FROM finance_idempotency_keys WHERE scope=$1 AND key=$2",
        [scope, key],
      );
      if (existing) {
        if (existing.request_hash !== requestHash) {
          throw new ProblemException(
            "IDEMPOTENCY_KEY_REUSED",
            422,
            "Idempotency-Key đã được dùng cho nội dung yêu cầu khác",
          );
        }
        return existing.response;
      }
      const response = await perform(exec);
      await exec.query(
        `INSERT INTO finance_idempotency_keys (id, scope, key, request_hash, response)
        VALUES ($1::uuid, $2, $3, $4, $5::jsonb) RETURNING id`,
        [randomUUID(), scope, key, requestHash, JSON.stringify(response)],
      );
      return response;
    });
  }
}
