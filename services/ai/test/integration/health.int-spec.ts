import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { INestApplication } from "@nestjs/common";
import { createLogger, loadEnv } from "@ticketing/common";
import { exportSPKI, generateKeyPair } from "jose";
import request from "supertest";
import { EMBEDDER, LLM_CLIENT } from "../../src/app.tokens";
import { createApp } from "../../src/bootstrap";
import { envSchema } from "../../src/config/env.schema";
import { AiSwitch } from "../../src/modules/ai-core/ai-switch";
import type { Embedder } from "../../src/modules/embedding/embedder";
import { AiInputTooLongError, LlmBudgetExceededError } from "../../src/modules/llm/llm.errors";
import type { LlmClient } from "../../src/modules/llm/llm.types";
import { AiDb, startAiDb, toVectorLiteral } from "../support/ai-db";

describe("ai-service (integration, postgres-ai with pgvector via Testcontainers)", () => {
  let db: AiDb;
  let app: INestApplication;
  let dbStopped = false;

  beforeAll(async () => {
    db = await startAiDb();
    const pair = await generateKeyPair("RS256");
    const env = loadEnv(envSchema, {
      NODE_ENV: "test",
      PORT: "3999",
      DATABASE_URL: db.appUrl,
      AUTH_ISSUER: "https://identity.test",
      AUTH_AUDIENCE: "ticketing-api",
      AUTH_PUBLIC_KEY_PEM: await exportSPKI(pair.publicKey),
      LLM_PROVIDER: "mock",
      LLM_DAILY_TOKEN_BUDGET: "2000",
      AI_RETRY_AFTER_S: "42",
      LLM_MAX_INPUT_CHARS: "500",
      EMBED_MAX_INPUT_CHARS: "300",
    });
    app = await createApp(env, createLogger("ai-test", { level: "silent" }));
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    if (!dbStopped) {
      await db?.admin.end();
      await db?.container.stop();
    }
  });

  describe("migration on an empty database (run as ai_user)", () => {
    it("has the vector extension and every ai_db table", async () => {
      const ext = await db.admin.query<{ extversion: string }>(
        "SELECT extversion FROM pg_extension WHERE extname = 'vector'",
      );
      expect(ext.rows).toHaveLength(1);
      const tables = await db.admin.query<{ tablename: string }>(
        "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1",
      );
      expect(tables.rows.map((r) => r.tablename)).toEqual([
        "categories",
        "chat_messages",
        "chat_sessions",
        "eval_cases",
        "faq_chunks",
        "faq_documents",
        "interactions",
        "item_neighbors",
        "items",
        "llm_usage",
        "outbox_events",
        "processed_events",
      ]);
    });

    it("creates HNSW (cosine) and GIN indexes", async () => {
      const idx = await db.admin.query<{ indexname: string; indexdef: string }>(
        "SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND (indexdef ILIKE '%hnsw%' OR indexdef ILIKE '%gin%') ORDER BY 1",
      );
      expect(idx.rows.map((r) => r.indexname)).toEqual([
        "faq_chunks_embedding_hnsw_idx",
        "faq_chunks_tsv_gin_idx",
        "items_embedding_hnsw_idx",
        "items_tsv_gin_idx",
      ]);
      expect(idx.rows.find((r) => r.indexname === "items_embedding_hnsw_idx")?.indexdef).toContain(
        "vector_cosine_ops",
      );
    });
  });

  describe("vector(768) + tsvector round trip with the Mock embedder", () => {
    it("stores 768-d vectors, ranks by cosine distance and uses the HNSW index", async () => {
      const embedder = app.get<Embedder>(EMBEDDER);
      const texts = [
        "Đêm nhạc acoustic tại Nhà hát Lớn",
        "Áo thun lưu niệm tour",
        "Hội thảo công nghệ",
      ];
      const vectors = await embedder.embed(texts, "kb-index");
      const ids: string[] = [];
      for (const [i, text] of texts.entries()) {
        const id = randomUUID();
        ids.push(id);
        await db.admin.query(
          `INSERT INTO items (id, item_type, ref_id, title, content, embedding, embedding_model, synthetic, source)
           VALUES ($1, 'EVENT', $2, $3, $3, $4::vector, $5, true, 'int-test')`,
          [id, randomUUID(), text, toVectorLiteral(vectors[i] ?? []), embedder.model],
        );
      }
      const query = toVectorLiteral(vectors[0] ?? []);
      const ranked = await db.admin.query<{ id: string; distance: number }>(
        "SELECT id, embedding <=> $1::vector AS distance FROM items ORDER BY embedding <=> $1::vector LIMIT 3",
        [query],
      );
      expect(ranked.rows[0]?.id).toBe(ids[0]);
      expect(Number(ranked.rows[0]?.distance)).toBeCloseTo(0, 5);

      const client = await db.admin.connect();
      try {
        await client.query("BEGIN");
        await client.query("SET LOCAL enable_seqscan = off");
        const plan = await client.query<{ "QUERY PLAN": string }>(
          "EXPLAIN SELECT id FROM items ORDER BY embedding <=> $1::vector LIMIT 3",
          [query],
        );
        await client.query("ROLLBACK");
        expect(plan.rows.map((r) => r["QUERY PLAN"]).join("\n")).toContain(
          "items_embedding_hnsw_idx",
        );
      } finally {
        client.release();
      }
    });

    it("rejects a vector with the wrong dimension", async () => {
      await expect(
        db.admin.query(
          `INSERT INTO items (id, item_type, ref_id, title, content, embedding, embedding_model)
           VALUES ($1, 'EVENT', $2, 't', 'c', '[1,2,3]'::vector, 'm')`,
          [randomUUID(), randomUUID()],
        ),
      ).rejects.toThrow(/768/);
    });

    it("fills the generated tsv column for full-text search", async () => {
      const id = randomUUID();
      await db.admin.query(
        `INSERT INTO items (id, item_type, ref_id, title, content) VALUES ($1, 'MERCH', $2, 'Mũ lưỡi trai', 'phiên bản giới hạn')`,
        [id, randomUUID()],
      );
      const hit = await db.admin.query(
        "SELECT id FROM items WHERE tsv @@ plainto_tsquery('simple', 'giới hạn')",
      );
      expect(hit.rows.map((r: { id: string }) => r.id)).toContain(id);
    });
  });

  describe("hand-written constraints", () => {
    it("requires embedding_model whenever an embedding is stored", async () => {
      const v = toVectorLiteral(new Array<number>(768).fill(0.01));
      await expect(
        db.admin.query(
          `INSERT INTO items (id, item_type, ref_id, title, content, embedding) VALUES ($1, 'EVENT', $2, 't', 'c', $3::vector)`,
          [randomUUID(), randomUUID(), v],
        ),
      ).rejects.toThrow(/items_embedding_model_chk/);
    });

    it("records a purchase of the same order+item only once", async () => {
      const item = randomUUID();
      await db.admin.query(
        `INSERT INTO items (id, item_type, ref_id, title, content) VALUES ($1, 'EVENT', $2, 't', 'c')`,
        [item, randomUUID()],
      );
      const order = randomUUID();
      const insert = () =>
        db.admin.query(
          `INSERT INTO interactions (user_id, item_id, kind, order_id) VALUES ($1, $2, 'PURCHASE', $3)`,
          [randomUUID(), item, order],
        );
      await insert();
      await expect(insert()).rejects.toThrow(/interactions_purchase_once_idx/);
      await expect(
        db.admin.query(
          `INSERT INTO interactions (user_id, item_id, kind) VALUES ($1, $2, 'PURCHASE')`,
          [randomUUID(), item],
        ),
      ).rejects.toThrow(/interactions_purchase_order_chk/);
    });

    it("review fixes: faq trusted defaults false; anonymous_id and purpose are format-checked", async () => {
      const doc = randomUUID();
      await db.admin.query(
        `INSERT INTO faq_documents (id, title, source, content) VALUES ($1, 't', 'int', 'c')`,
        [doc],
      );
      const trusted = await db.admin.query<{ trusted: boolean }>(
        "SELECT trusted FROM faq_documents WHERE id = $1",
        [doc],
      );
      expect(trusted.rows[0]?.trusted).toBe(false);

      const item = randomUUID();
      await db.admin.query(
        `INSERT INTO items (id, item_type, ref_id, title, content) VALUES ($1, 'EVENT', $2, 't', 'c')`,
        [item, randomUUID()],
      );
      const view = (anon: string) =>
        db.admin.query(
          `INSERT INTO interactions (anonymous_id, item_id, kind) VALUES ($1, $2, 'VIEW')`,
          [anon, item],
        );
      await expect(view("V1StGXR8_Z5jdHi6B-myT")).resolves.toBeDefined();
      await expect(view("alice@example.com")).rejects.toThrow(
        /interactions_anonymous_id_format_chk/,
      );

      const usage = (purpose: string) =>
        db.admin.query(
          `INSERT INTO llm_usage (id, purpose, provider, model, status, input_tokens, output_tokens, latency_ms)
           VALUES ($1, $2, 'mock', 'mock-llm', 'OK', 0, 0, 0)`,
          [randomUUID(), purpose],
        );
      await expect(usage("Free text with PII a@b.vn")).rejects.toThrow(
        /llm_usage_purpose_format_chk/,
      );
    });

    it("refuses a citation outside the retrieved chunks and defaults a 30-day TTL", async () => {
      const session = randomUUID();
      await db.admin.query("INSERT INTO chat_sessions (id) VALUES ($1)", [session]);
      const retrieved = [randomUUID()];
      await expect(
        db.admin.query(
          `INSERT INTO chat_messages (id, session_id, role, content, retrieved_chunk_ids, cited_chunk_ids)
           VALUES ($1, $2, 'ASSISTANT', 'x', $3::uuid[], $4::uuid[])`,
          [randomUUID(), session, retrieved, [randomUUID()]],
        ),
      ).rejects.toThrow(/chat_messages_cited_subset_chk/);
      const ttl = await db.admin.query<{ days: number }>(
        "SELECT round(extract(epoch FROM expires_at - created_at) / 86400)::int AS days FROM chat_sessions WHERE id = $1",
        [session],
      );
      expect(ttl.rows[0]?.days).toBe(30);
    });
  });

  describe("LlmClient (Mock) against llm_usage", () => {
    it("writes usage rows and enforces the daily budget from the database", async () => {
      const llm = app.get<LlmClient>(LLM_CLIENT);
      await llm.generate({ purpose: "eval", system: "s", prompt: "xin chào" });
      const rows = await db.admin.query<{ status: string; provider: string }>(
        "SELECT status, provider FROM llm_usage WHERE purpose = 'eval'",
      );
      expect(rows.rows).toEqual([{ status: "OK", provider: "mock" }]);

      // Một lượt khác hôm nay đã tiêu gần hết trần 2000 token.
      await db.admin.query(
        `INSERT INTO llm_usage (id, purpose, provider, model, status, input_tokens, output_tokens, latency_ms)
         VALUES ($1, 'smoke', 'mock', 'mock-llm', 'OK', 1500, 400, 1)`,
        [randomUUID()],
      );
      await expect(
        llm.generate({ purpose: "eval", system: "s", prompt: "xin chào" }),
      ).rejects.toBeInstanceOf(LlmBudgetExceededError);
    });
  });

  describe("real AiCoreModule wiring reads the caps from env", () => {
    it("LLM_MAX_INPUT_CHARS and EMBED_MAX_INPUT_CHARS reach the DI-built clients", async () => {
      const llm = app.get<LlmClient>(LLM_CLIENT);
      await expect(
        llm.generate({ purpose: "eval", system: "s", prompt: "x".repeat(600) }),
      ).rejects.toBeInstanceOf(AiInputTooLongError);
      const embedder = app.get<Embedder>(EMBEDDER);
      await expect(embedder.embed(["y".repeat(301)], "kb-index")).rejects.toBeInstanceOf(
        AiInputTooLongError,
      );
    });
  });

  describe("HTTP", () => {
    it("GET /health/live and /health/ready → 200", async () => {
      await request(app.getHttpServer()).get("/health/live").expect(200, { status: "ok" });
      await request(app.getHttpServer()).get("/health/ready").expect(200, { status: "ok" });
    });

    it("GET /v1/status → 200 with the configured (mock) models", async () => {
      const res = await request(app.getHttpServer()).get("/v1/status").expect(200);
      expect(res.body).toEqual({
        status: "ok",
        llm_model: "mock-llm",
        embedding_model: "mock-embedding",
        embedding_dim: 768,
      });
    });

    it("AI_ENABLED off → /v1/* is 503 AI_DEGRADED with Retry-After; health stays 200", async () => {
      const aiSwitch = app.get(AiSwitch);
      aiSwitch.set(false);
      try {
        const res = await request(app.getHttpServer())
          .get("/v1/status")
          .set("X-Request-Id", "rid-ai-off")
          .expect(503);
        expect(res.headers["content-type"]).toContain("application/problem+json");
        expect(res.headers["retry-after"]).toBe("42");
        expect(res.body).toMatchObject({
          status: 503,
          code: "AI_DEGRADED",
          request_id: "rid-ai-off",
          reason: "AI_DISABLED",
        });
        // Route không tồn tại cũng 503 (không lộ cấu trúc API khi đang tắt).
        await request(app.getHttpServer()).get("/v1/chat").expect(503);
        await request(app.getHttpServer()).get("/health/ready").expect(200);
        await request(app.getHttpServer()).get("/metrics").expect(200);
      } finally {
        aiSwitch.set(true);
      }
      await request(app.getHttpServer()).get("/v1/status").expect(200);
    });

    it("GET /metrics exposes AI provider metrics", async () => {
      const res = await request(app.getHttpServer()).get("/metrics").expect(200);
      expect(res.text).toContain("ai_provider_calls_total");
      expect(res.text).toContain("http_server_request_duration_seconds");
    });

    it("GET /docs serves Swagger UI", async () => {
      await request(app.getHttpServer()).get("/docs").expect(200);
    });

    it("GET /health/ready → 503 problem+json once the DB is gone", async () => {
      await db.admin.end();
      await db.container.stop();
      dbStopped = true;
      const res = await request(app.getHttpServer()).get("/health/ready").expect(503);
      expect(res.body).toMatchObject({ code: "NOT_READY", status: 503 });
    });
  });
});
