import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type { AiPurpose } from "./llm.types";

export type UsageStatus = "OK" | "ERROR" | "TIMEOUT" | "REJECTED";

export interface UsageRecord {
  purpose: AiPurpose;
  provider: string;
  model: string;
  status: UsageStatus;
  inputTokens: number;
  outputTokens: number;
  tokensEstimated: boolean;
  latencyMs: number;
  errorCode?: string;
}

/** Cổng ghi/đọc mức dùng token; bản Postgres dùng bảng llm_usage, bản bộ nhớ dùng cho unit test. */
export interface UsageStore {
  tokensUsedSince(since: Date): Promise<number>;
  record(entry: UsageRecord): Promise<void>;
}

export function startOfUtcDay(nowMs: number): Date {
  const d = new Date(nowMs);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

export class PgUsageStore implements UsageStore {
  constructor(private readonly pool: Pool) {}

  async tokensUsedSince(since: Date): Promise<number> {
    const { rows } = await this.pool.query<{ used: string }>(
      `SELECT COALESCE(SUM(input_tokens + output_tokens), 0)::text AS used
         FROM llm_usage WHERE created_at >= $1`,
      [since],
    );
    return Number(rows[0]?.used ?? 0);
  }

  async record(entry: UsageRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO llm_usage (id, purpose, provider, model, status, input_tokens, output_tokens,
                              tokens_estimated, latency_ms, error_code)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        randomUUID(),
        entry.purpose,
        entry.provider,
        entry.model,
        entry.status,
        entry.inputTokens,
        entry.outputTokens,
        entry.tokensEstimated,
        entry.latencyMs,
        entry.errorCode ?? null,
      ],
    );
  }
}

export class InMemoryUsageStore implements UsageStore {
  readonly records: Array<UsageRecord & { at: number }> = [];

  constructor(private readonly now: () => number = Date.now) {}

  tokensUsedSince(since: Date): Promise<number> {
    const total = this.records
      .filter((r) => r.at >= since.getTime())
      .reduce((sum, r) => sum + r.inputTokens + r.outputTokens, 0);
    return Promise.resolve(total);
  }

  record(entry: UsageRecord): Promise<void> {
    this.records.push({ ...entry, at: this.now() });
    return Promise.resolve();
  }
}
