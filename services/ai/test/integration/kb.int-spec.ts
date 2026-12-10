import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { INestApplication } from "@nestjs/common";
import { createLogger, loadEnv } from "@ticketing/common";
import { exportSPKI, generateKeyPair, KeyLike, SignJWT } from "jose";
import { Pool } from "pg";
import request from "supertest";
import { createApp } from "../../src/bootstrap";
import { envSchema } from "../../src/config/env.schema";
import type { Embedder } from "../../src/modules/embedding/embedder";
import { LlmCircuitOpenError } from "../../src/modules/llm/llm.errors";
import { documentIdFor } from "../../src/modules/kb/chunker";
import { evaluateRetrieval, loadEvalCases } from "../../src/modules/kb/kb-eval";
import { KbIndexer } from "../../src/modules/kb/kb-indexer";
import { KbRetriever } from "../../src/modules/kb/kb-retriever";
import { DEFAULT_EVAL_DRAFT_PATH, loadKbSources } from "../../src/modules/kb/kb-sources";
import { KbRepository } from "../../src/modules/kb/kb.repository";
import { KbService } from "../../src/modules/kb/kb.service";
import { AiDb, startAiDb } from "../support/ai-db";

/**
 * AI-05 trên pgvector thật (Testcontainers), Embedder Mock (vector tất định, không mang ngữ nghĩa):
 * seed kho tri thức nội bộ, truy xuất lai RRF, hit@k trên tập câu nháp, tự quay về tsvector khi
 * Embedder lỗi, và API admin chỉ cho ADMIN.
 */
const silent = createLogger("ai-test", { level: "silent" });

/** Embedder luôn lỗi như khi circuit breaker mở (Gemini hết quota/timeout liên tục). */
const brokenEmbedder: Embedder = {
  model: "mock-embedding",
  dim: 768,
  embed: () => Promise.reject(new LlmCircuitOpenError()),
};

describe("knowledge base + hybrid retrieval (integration)", () => {
  let db: AiDb;
  let app: INestApplication;
  let pool: Pool;
  let privateKey: KeyLike;

  const sign = (roles: string[]): Promise<string> =>
    new SignJWT({ roles })
      .setProtectedHeader({ alg: "RS256", kid: "test" })
      .setSubject(randomUUID())
      .setIssuer("https://identity.test")
      .setAudience("ticketing-api")
      .setExpirationTime("5m")
      .sign(privateKey);

  beforeAll(async () => {
    db = await startAiDb();
    pool = new Pool({ connectionString: db.appUrl });
    const pair = await generateKeyPair("RS256");
    privateKey = pair.privateKey;
    const env = loadEnv(envSchema, {
      NODE_ENV: "test",
      PORT: "3999",
      DATABASE_URL: db.appUrl,
      AUTH_ISSUER: "https://identity.test",
      AUTH_AUDIENCE: "ticketing-api",
      AUTH_PUBLIC_KEY_PEM: await exportSPKI(pair.publicKey),
      LLM_PROVIDER: "mock",
    });
    app = await createApp(env, silent);
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    await db?.admin.end();
    await db?.container.stop();
  });

  it("seeds internal documents idempotently and hit@k runs on the draft set with hybrid RRF", async () => {
    const kb = app.get(KbService);
    const sources = loadKbSources();
    const first = await kb.seed(sources);
    expect(first.changed).toBe(sources.length);
    expect(first.index?.embedding_error).toBeNull();
    expect(first.index?.embedded_chunks).toBe(first.index?.chunks);
    // Chạy lại: không đổi gì, không embed lại (không tốn quota).
    expect(await kb.seed(sources)).toEqual({ documents: sources.length, changed: 0, index: null });

    const retriever = app.get(KbRetriever);
    // Vector Mock không mang ngữ nghĩa nên không kiểm vị trí top-k của RRF; chỉ kiểm hai nhánh được
    // gộp và hạng của nhánh tsvector được giữ nguyên trong kết quả.
    const result = await retriever.search("Giá bán lại vé tối đa bao nhiêu phần trăm giá gốc?", 50);
    expect(result.mode).toBe("hybrid");
    const resaleCap = result.chunks.find(
      (c) => c.document_id === documentIdFor("policy:resale") && c.ord === 1,
    );
    expect(resaleCap).toMatchObject({ source: "adr-0017", heading: "Giá bán lại tối đa" });
    expect(resaleCap?.lexical_rank).toBeLessThanOrEqual(3);
    expect(result.chunks.some((c) => c.lexical_rank !== null && c.vector_rank !== null)).toBe(true);

    const cases = loadEvalCases(DEFAULT_EVAL_DRAFT_PATH);
    const report = await evaluateRetrieval(cases, (q) => retriever.candidates(q), { pauseMs: 0 });
    expect(report.cases).toBe(cases.length);
    expect(report.vector_unavailable).toBe(0);
    for (const m of [report.lexical, report.vector, report.hybrid]) {
      expect(m.queries).toBe(cases.length);
      for (const value of [m.hit1, m.hit3, m.hit5, m.mrr10]) {
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(1);
      }
    }
  });

  it("falls back to tsvector only when the Embedder fails, at index and at query time", async () => {
    const repo = new KbRepository(pool);
    const id = randomUUID();
    await repo.upsertDocument({
      id,
      eventId: null,
      title: "Quy định gửi xe",
      source: "adr-9999",
      sourceUrl: null,
      content: "## Gửi xe máy\n\nBãi giữ xe máy mở cửa trước giờ diễn hai tiếng.",
      trusted: true,
    });
    const indexer = new KbIndexer(repo, brokenEmbedder, silent, {
      batchSize: 50,
      pauseMs: 0,
      embeddingEnabled: () => true,
    });
    const doc = await repo.getDocument(id);
    const indexed = await indexer.index(doc ? [doc] : []);
    expect(indexed).toMatchObject({
      chunks: 1,
      embedded_chunks: 0,
      embedding_error: "LLM_CIRCUIT_OPEN",
    });

    const retriever = new KbRetriever(repo, brokenEmbedder, silent, {
      embeddingEnabled: () => true,
    });
    const result = await retriever.search("bãi giữ xe máy mở cửa lúc nào", 3);
    expect(result.mode).toBe("lexical");
    expect(result.degraded_reason).toBe("LLM_CIRCUIT_OPEN");
    expect(result.chunks[0]).toMatchObject({
      document_id: id,
      heading: "Gửi xe máy",
      vector_rank: null,
    });
  });

  it("admin API: ADMIN can create (idempotent replay), reindex and archive; other roles get 403", async () => {
    const server = app.getHttpServer();
    const userToken = await sign(["USER"]);
    await request(server)
      .get("/v1/admin/kb/documents")
      .set("Authorization", `Bearer ${userToken}`)
      .expect(403);

    const admin = `Bearer ${await sign(["ADMIN"])}`;
    const id = randomUUID();
    const body = {
      title: "Quy định mang đồ ăn",
      source: "adr-9998",
      content: "## Đồ ăn\n\nKhông mang đồ ăn từ ngoài vào khu vực sân khấu.",
      trusted: true,
    };
    const created = await request(server)
      .put(`/v1/admin/kb/documents/${id}`)
      .set("Authorization", admin)
      .send(body)
      .expect(200);
    expect(created.body).toMatchObject({
      created: true,
      changed: true,
      document: { id, version: 1, chunk_count: 1, embedded_chunk_count: 1 },
      index: { chunks: 1, embedded_chunks: 1, embedding_error: null },
    });

    const replay = await request(server)
      .put(`/v1/admin/kb/documents/${id}`)
      .set("Authorization", admin)
      .send(body)
      .expect(200);
    expect(replay.body).toMatchObject({ created: false, changed: false, index: null });
    expect(replay.body.document.version).toBe(1);

    const reindexed = await request(server)
      .post(`/v1/admin/kb/reindex?document_id=${id}`)
      .set("Authorization", admin)
      .expect(200);
    expect(reindexed.body).toMatchObject({ documents: 1, chunks: 1, stale_documents: 0 });

    await request(server)
      .delete(`/v1/admin/kb/documents/${id}`)
      .set("Authorization", admin)
      .expect(204);
    const archived = await request(server)
      .get(`/v1/admin/kb/documents/${id}`)
      .set("Authorization", admin)
      .expect(200);
    expect(archived.body).toMatchObject({ status: "ARCHIVED", chunk_count: 0 });
    const search = await app.get(KbRetriever).search("mang đồ ăn vào sân khấu", 10);
    expect(search.chunks.some((c) => c.document_id === id)).toBe(false);
  });
});
