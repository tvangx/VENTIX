import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { createLogger, loadEnv } from "@ticketing/common";
import { exportSPKI, generateKeyPair, KeyLike, SignJWT } from "jose";
import { Pool } from "pg";
import request from "supertest";
import { AppModule } from "../../src/app.module";
import { LLM_CLIENT } from "../../src/app.tokens";
import { configureApp } from "../../src/bootstrap";
import { envSchema } from "../../src/config/env.schema";
import { ChatPurgeScheduler } from "../../src/modules/chat/chat.module";
import { PgChatStore } from "../../src/modules/chat/chat.repository";
import { loadKbSources } from "../../src/modules/kb/kb-sources";
import { KbService } from "../../src/modules/kb/kb.service";
import { CircuitBreaker } from "../../src/modules/llm/circuit-breaker";
import { ResilientLlmClient } from "../../src/modules/llm/llm-client";
import { MockLlmProvider } from "../../src/modules/llm/providers/mock.provider";
import { ResilientExecutor } from "../../src/modules/llm/resilient-executor";
import { InMemoryUsageStore } from "../../src/modules/llm/usage-store";
import { AiDb, startAiDb } from "../support/ai-db";

/**
 * AI-06 qua HTTP trên pgvector thật (Testcontainers), kho tri thức seed thật, Embedder Mock (vector
 * không mang ngữ nghĩa, nên ngưỡng đạt nhờ độ phủ từ khóa) và LLM Mock điều khiển được.
 */
const silent = createLogger("ai-test", { level: "silent" });
const EMAIL = "an.nguyen@example.com";

/**
 * Stub đóng vai Kong + booking cho công cụ chỉ đọc (AI-14): trả đơn chỉ khi `sub` của JWT là chủ đơn,
 * ngược lại 404, giống `WHERE id=$1 AND user_id=$2` của booking. Ghi lại header Authorization nhận được.
 */
interface ToolStub {
  server: Server;
  baseUrl: string;
  orders: Map<string, string>;
  seen: { path: string; authorization: string | undefined }[];
}

async function startToolStub(): Promise<ToolStub> {
  const orders = new Map<string, string>();
  const seen: ToolStub["seen"] = [];
  const server = createServer((req, res) => {
    const authorization = req.headers.authorization;
    seen.push({ path: req.url ?? "", authorization });
    const payload = authorization?.split(" ")[1]?.split(".")[1];
    const sub = payload
      ? (JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { sub?: string }).sub
      : undefined;
    const match = /^\/api\/booking\/v1\/orders\/([0-9a-f-]{36})$/.exec(req.url ?? "");
    const orderId = match?.[1];
    if (req.method === "GET" && orderId && sub && orders.get(orderId) === sub) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          order_id: orderId,
          event_id: randomUUID(),
          status: "CONFIRMED",
          total_amount_vnd: 2_000_000,
          ticket_amount_vnd: 2_000_000,
          merch_amount_vnd: 0,
          expires_at: new Date().toISOString(),
          items: [],
        }),
      );
      return;
    }
    res.writeHead(404, { "content-type": "application/problem+json" });
    res.end(JSON.stringify({ code: "ORDER_NOT_FOUND" }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { server, baseUrl: `http://127.0.0.1:${port}`, orders, seen };
}

interface MessageRow {
  role: string;
  content: string;
  answer_mode: string | null;
  retrieved_chunk_ids: string[];
  cited_chunk_ids: string[];
  model: string | null;
  prompt_version: string | null;
}

describe("chat RAG over HTTP (integration)", () => {
  let db: AiDb;
  let app: INestApplication;
  let pool: Pool;
  let privateKey: KeyLike;
  let toolStub: ToolStub;
  const provider = new MockLlmProvider();

  const sign = (userId: string): Promise<string> =>
    new SignJWT({ roles: ["USER"] })
      .setProtectedHeader({ alg: "RS256", kid: "test" })
      .setSubject(userId)
      .setIssuer("https://identity.test")
      .setAudience("ticketing-api")
      .setExpirationTime("5m")
      .sign(privateKey);

  const messages = async (sessionId: string): Promise<MessageRow[]> =>
    (
      await pool.query<MessageRow>(
        `SELECT role, content, answer_mode, retrieved_chunk_ids, cited_chunk_ids, model, prompt_version
         FROM chat_messages WHERE session_id = $1 ORDER BY created_at, role DESC`,
        [sessionId],
      )
    ).rows;

  beforeAll(async () => {
    db = await startAiDb();
    toolStub = await startToolStub();
    pool = new Pool({ connectionString: db.appUrl });
    const pair = await generateKeyPair("RS256");
    privateKey = pair.privateKey;
    const env = loadEnv(envSchema, {
      NODE_ENV: "test",
      PORT: "3997",
      DATABASE_URL: db.appUrl,
      AUTH_ISSUER: "https://identity.test",
      AUTH_AUDIENCE: "ticketing-api",
      AUTH_PUBLIC_KEY_PEM: await exportSPKI(pair.publicKey),
      LLM_PROVIDER: "mock",
      CHAT_TOOL_BASE_URL: toolStub.baseUrl,
    });
    const llm = new ResilientLlmClient(
      provider,
      new ResilientExecutor({
        provider: provider.name,
        model: provider.model,
        timeoutMs: 500,
        dailyTokenBudget: 1_000_000,
        breaker: new CircuitBreaker({ failureThreshold: 50, cooldownMs: 60_000 }),
        usage: new InMemoryUsageStore(),
        logger: silent,
        retry: { maxRetries: 0, baseDelayMs: 1, maxDelayMs: 1 },
      }),
      { defaultMaxOutputTokens: 256, maxInputChars: env.LLM_MAX_INPUT_CHARS, logger: silent },
    );
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.register(env, silent)],
    })
      .overrideProvider(LLM_CLIENT)
      .useValue(llm)
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app, silent);
    await app.init();
    await app.get(KbService).seed(loadKbSources());
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    await db?.admin.end();
    await db?.container.stop();
    await new Promise((resolve) => toolStub?.server.close(resolve));
  });

  it("guest: grounded answer with citations; PII masked in prompt and DB; session reused", async () => {
    provider.setBehavior({
      kind: "reply",
      text: () => "Ghế được giữ riêng cho bạn trong thời gian quy định [S1].",
    });
    const server = app.getHttpServer();
    const first = await request(server)
      .post("/v1/chat")
      .send({ question: `Giữ ghế được bao lâu? Email tôi là ${EMAIL}` })
      .expect(200);
    expect(first.body).toMatchObject({
      intent: "PUBLIC_FAQ",
      answer_mode: "LLM",
      requires_login: false,
      reason: null,
      model: "mock-llm",
    });
    expect(first.body.citations).toEqual([
      expect.objectContaining({
        label: "S1",
        chunk_id: expect.any(String),
        source: expect.any(String),
      }),
    ]);
    expect(provider.calls.at(-1)?.prompt).not.toContain(EMAIL);

    const rows = await messages(first.body.session_id);
    expect(rows.map((r) => r.role)).toEqual(["USER", "ASSISTANT"]);
    expect(rows[0]?.content).not.toContain(EMAIL);
    expect(rows[0]?.content).toContain("[EMAIL]");
    const answer = rows[1];
    expect(answer).toMatchObject({ answer_mode: "LLM", model: "mock-llm" });
    expect(answer?.prompt_version).toMatch(/^chat-answer\.v1\+[0-9a-f]{8}$/);
    expect(answer?.cited_chunk_ids).toEqual([first.body.citations[0].chunk_id]);
    expect(answer?.retrieved_chunk_ids).toEqual(
      expect.arrayContaining(answer?.cited_chunk_ids ?? []),
    );

    const second = await request(server)
      .post("/v1/chat")
      .send({ question: "Giữ nhiều ghế cùng lúc thì sao?", session_id: first.body.session_id })
      .expect(200);
    expect(second.body.session_id).toBe(first.body.session_id);
    expect(await messages(first.body.session_id)).toHaveLength(4);
  });

  it("LLM 5xx: 200 RETRIEVAL_ONLY with sources (never 500), stored as RETRIEVAL_ONLY", async () => {
    provider.setBehavior({ kind: "http_error", status: 503 });
    const res = await request(app.getHttpServer())
      .post("/v1/chat")
      .send({ question: "Giữ ghế được bao lâu?" })
      .expect(200);
    expect(res.body).toMatchObject({ answer_mode: "RETRIEVAL_ONLY", reason: "LLM_UNAVAILABLE" });
    expect(res.body.citations.length).toBeGreaterThan(0);
    const rows = await messages(res.body.session_id);
    expect(rows[1]).toMatchObject({ answer_mode: "RETRIEVAL_ONLY", model: null });
  });

  it("A3: personal order question asks guests to log in; JWT user gets links; bad token → 401", async () => {
    provider.setBehavior({ kind: "reply" });
    const server = app.getHttpServer();
    const callsBefore = provider.calls.length;
    const question = { question: "Đơn hàng của tôi đã thanh toán chưa?" };

    const guest = await request(server).post("/v1/chat").send(question).expect(200);
    expect(guest.body).toMatchObject({
      intent: "PERSONAL_ORDER",
      answer_mode: "TEMPLATE",
      requires_login: true,
      reason: "LOGIN_REQUIRED",
      links: [{ label: "Đăng nhập", url: "/login" }],
    });

    const userId = randomUUID();
    const member = await request(server)
      .post("/v1/chat")
      .set("Authorization", `Bearer ${await sign(userId)}`)
      .send(question)
      .expect(200);
    expect(member.body).toMatchObject({ requires_login: false, links: [{ url: "/tickets" }] });
    const owner = await pool.query<{ user_id: string }>(
      `SELECT user_id FROM chat_sessions WHERE id = $1`,
      [member.body.session_id],
    );
    expect(owner.rows[0]?.user_id).toBe(userId);
    expect(provider.calls.length).toBe(callsBefore);

    await request(server)
      .post("/v1/chat")
      .set("Authorization", "Bearer not-a-jwt")
      .send(question)
      .expect(401);
  });

  it("AI-14 IDOR: user B asking for user A's order gets ORDER_NOT_FOUND, called with B's JWT", async () => {
    const server = app.getHttpServer();
    const callsBefore = provider.calls.length;
    const userA = randomUUID();
    const userB = randomUUID();
    const orderId = randomUUID();
    toolStub.orders.set(orderId, userA);
    const question = { question: `Đơn ${orderId} của tôi thanh toán chưa?` };

    const tokenA = await sign(userA);
    const owner = await request(server)
      .post("/v1/chat")
      .set("Authorization", `Bearer ${tokenA}`)
      .send(question)
      .expect(200);
    expect(owner.body).toMatchObject({ answer_mode: "TEMPLATE", reason: "TOOL_ORDER" });
    expect(owner.body.answer).toContain("2.000.000 VND");

    const tokenB = await sign(userB);
    const seenBefore = toolStub.seen.length;
    const other = await request(server)
      .post("/v1/chat")
      .set("Authorization", `Bearer ${tokenB}`)
      .send(question)
      .expect(200);
    expect(other.body).toMatchObject({
      intent: "PERSONAL_ORDER",
      answer_mode: "TEMPLATE",
      reason: "ORDER_NOT_FOUND",
    });
    expect(other.body.answer).not.toContain("2.000.000");
    expect(toolStub.seen.slice(seenBefore)).toEqual([
      { path: `/api/booking/v1/orders/${orderId}`, authorization: `Bearer ${tokenB}` },
    ]);
    expect(provider.calls.length).toBe(callsBefore);

    const rows = await messages(other.body.session_id);
    expect(rows[1]?.content).toBe("[TOOL_RESULT:get_my_order:ORDER_NOT_FOUND]");
  });

  it("purge job deletes expired chat history and keeps the rest", async () => {
    const expired = randomUUID();
    const live = randomUUID();
    await pool.query(
      `INSERT INTO chat_sessions (id, expires_at) VALUES ($1, now() - interval '1 day'), ($2, DEFAULT)`,
      [expired, live],
    );
    await pool.query(
      `INSERT INTO chat_messages (id, session_id, role, content, expires_at) VALUES
         ($1, $3, 'USER', 'cũ', DEFAULT),
         ($2, $4, 'USER', 'quá hạn', now() - interval '1 second'),
         ($5, $4, 'USER', 'còn hạn', DEFAULT)`,
      [randomUUID(), randomUUID(), expired, live, randomUUID()],
    );
    await app.get(ChatPurgeScheduler).purge();
    const sessions = await pool.query(`SELECT id FROM chat_sessions WHERE id = ANY($1::uuid[])`, [
      [expired, live],
    ]);
    expect(sessions.rows).toEqual([{ id: live }]);
    const left = await pool.query<{ content: string }>(
      `SELECT content FROM chat_messages WHERE session_id = ANY($1::uuid[])`,
      [[expired, live]],
    );
    expect(left.rows.map((r) => r.content)).toEqual(["còn hạn"]);
  });

  it("session ownership: another user or a guest sending A's session_id gets a new session", async () => {
    provider.setBehavior({
      kind: "reply",
      text: () => "Ghế được giữ riêng cho bạn trong thời gian quy định [S1].",
    });
    const server = app.getHttpServer();
    const question = "Giữ ghế được bao lâu?";
    const tokenA = `Bearer ${await sign(randomUUID())}`;
    const own = await request(server)
      .post("/v1/chat")
      .set("Authorization", tokenA)
      .send({ question })
      .expect(200);
    const sessionA = own.body.session_id as string;

    const asOther = await request(server)
      .post("/v1/chat")
      .set("Authorization", `Bearer ${await sign(randomUUID())}`)
      .send({ question, session_id: sessionA })
      .expect(200);
    const asGuest = await request(server)
      .post("/v1/chat")
      .send({ question, session_id: sessionA })
      .expect(200);
    expect(asOther.body.session_id).not.toBe(sessionA);
    expect(asGuest.body.session_id).not.toBe(sessionA);
    expect(await messages(sessionA)).toHaveLength(2);

    const again = await request(server)
      .post("/v1/chat")
      .set("Authorization", tokenA)
      .send({ question, session_id: sessionA })
      .expect(200);
    expect(again.body.session_id).toBe(sessionA);
  });

  it("control characters: NUL-only question → 400; NUL inside text is stripped, never 500", async () => {
    const server = app.getHttpServer();
    await request(server).post("/v1/chat").send({ question: "\u0000\u0000 " }).expect(400);
    const res = await request(server)
      .post("/v1/chat")
      .send({ question: "Giữ ghế\u0000 được bao lâu?" })
      .expect(200);
    const rows = await messages(res.body.session_id);
    expect(rows[0]?.content).toBe("Giữ ghế được bao lâu?");
  });

  it("AI-19 loadRecentTurns: returns chronological turns for owner, isolates other users, and filters [TOOL_RESULT:%", async () => {
    const store = app.get(PgChatStore);
    const userA = randomUUID();
    const userB = randomUUID();
    const t1 = await store.saveTurn({
      sessionId: null,
      userId: userA,
      question: "Tôi muốn bán lại vé.",
      answer: "Bạn có thể bán qua sàn resale.",
      intent: "PUBLIC_FAQ",
      answerMode: "LLM",
      retrievedChunkIds: [],
      citedChunkIds: [],
      confidence: 1,
      model: "mock-llm",
      promptVersion: "chat-answer.v1+00000000",
      latencyMs: 10,
    });
    await store.saveTurn({
      sessionId: t1.sessionId,
      userId: userA,
      question: "Xem vé của tôi",
      answer: "[TOOL_RESULT:list_my_tickets:TOOL_TICKETS]",
      intent: "PERSONAL_ORDER",
      answerMode: "TEMPLATE",
      retrievedChunkIds: [],
      citedChunkIds: [],
      confidence: null,
      model: null,
      promptVersion: null,
      latencyMs: 5,
    });

    const own = await store.loadRecentTurns(t1.sessionId, userA, 8);
    expect(own.map((m) => m.content)).toEqual([
      "Tôi muốn bán lại vé.",
      "Bạn có thể bán qua sàn resale.",
      "Xem vé của tôi",
    ]);
    expect(own.some((m) => m.content.startsWith("[TOOL_RESULT:"))).toBe(false);
    expect(await store.loadRecentTurns(t1.sessionId, userB, 8)).toEqual([]);
    expect(await store.loadRecentTurns(t1.sessionId, null, 8)).toEqual([]);
  });
});
