import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { PostgreSqlContainer, StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { Pool } from "pg";

/**
 * Cùng image đã ghim trong .env.example (POSTGRES_AI_IMAGE). Đổi digest thì đổi cả hai chỗ.
 * pgvector/pgvector:pg16 — PostgreSQL 16.16, extension vector 1.0.0 (kéo về 2026-12-09).
 */
export const PGVECTOR_IMAGE =
  "pgvector/pgvector@sha256:e6d8e5e37ceb25639628e11ca011b90ff6f2b7beb9c2698b2575f3b0038a4c30";

export interface AiDb {
  container: StartedPostgreSqlContainer;
  /** Superuser (chỉ để chuẩn bị/kiểm tra; service không bao giờ dùng). */
  admin: Pool;
  /** URL kết nối bằng ai_user (NOSUPERUSER), như service chạy thật. */
  appUrl: string;
}

/**
 * Giống postgres-ai thật: superuser tạo ai_user + extension vector (không "trusted"),
 * rồi migration chạy BẰNG ai_user trên DB rỗng.
 */
export async function startAiDb(): Promise<AiDb> {
  const container = await new PostgreSqlContainer(PGVECTOR_IMAGE)
    .withUsername("ai_admin")
    .withPassword("synthetic_test")
    .withDatabase("ai_db")
    .start();
  const admin = new Pool({ connectionString: container.getConnectionUri() });
  await admin.query(
    "CREATE ROLE ai_user LOGIN PASSWORD 'ai_test' NOSUPERUSER NOCREATEDB NOCREATEROLE",
  );
  await admin.query("ALTER DATABASE ai_db OWNER TO ai_user");
  await admin.query("ALTER SCHEMA public OWNER TO ai_user");
  await admin.query("CREATE EXTENSION IF NOT EXISTS vector");

  const url = new URL(container.getConnectionUri());
  url.username = "ai_user";
  url.password = "ai_test";
  const appUrl = url.toString();

  const migrator = new Pool({ connectionString: appUrl, max: 1 });
  try {
    const dir = resolve(__dirname, "../../prisma/migrations");
    for (const name of readdirSync(dir).sort()) {
      if (name.endsWith(".toml")) continue;
      await migrator.query(readFileSync(resolve(dir, name, "migration.sql"), "utf8"));
    }
  } finally {
    await migrator.end();
  }
  return { container, admin, appUrl };
}

/** Định dạng literal của pgvector: '[x1,x2,...]'. */
export function toVectorLiteral(vector: number[]): string {
  return `[${vector.join(",")}]`;
}
