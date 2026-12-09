import { Inject, Injectable, Module, OnModuleDestroy } from "@nestjs/common";
import { Pool } from "pg";
import { ENV, PG_POOL } from "../app.tokens";
import type { Env } from "../config/env.schema";

/**
 * Pool `pg` dùng chung cho ai_db (postgres-ai). Code runtime truy vấn SQL trực tiếp như finance,
 * vì cột vector/tsvector không được Prisma client hỗ trợ.
 */
@Injectable()
export class PgPoolHolder implements OnModuleDestroy {
  readonly pool: Pool;

  constructor(@Inject(ENV) env: Env) {
    this.pool = new Pool({
      connectionString: env.DATABASE_URL,
      max: 10,
      connectionTimeoutMillis: 2000,
    });
    // Lỗi của client nhàn rỗi (DB restart) không được làm sập process.
    this.pool.on("error", () => undefined);
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}

/** Kiểm tra DB cho /health/ready. */
@Injectable()
export class DbHealthService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async ping(): Promise<void> {
    await this.pool.query("SELECT 1");
  }
}

@Module({
  providers: [
    PgPoolHolder,
    { provide: PG_POOL, useFactory: (holder: PgPoolHolder) => holder.pool, inject: [PgPoolHolder] },
    DbHealthService,
  ],
  exports: [PG_POOL, DbHealthService],
})
export class DbModule {}
