import "reflect-metadata";
import { Writable } from "node:stream";
import { Controller, Get, Inject, INestApplication, Module, Query } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Public } from "@ticketing/auth-guard";
import { createLogger, loadEnv } from "@ticketing/common";
import { exportSPKI, generateKeyPair } from "jose";
import request from "supertest";
import { AppModule } from "../../src/app.module";
import { LLM_CLIENT } from "../../src/app.tokens";
import { configureApp } from "../../src/bootstrap";
import { envSchema } from "../../src/config/env.schema";
import { AiCoreModule } from "../../src/modules/ai-core/ai-core.module";
import { CircuitBreaker } from "../../src/modules/llm/circuit-breaker";
import { ResilientLlmClient } from "../../src/modules/llm/llm-client";
import type { LlmClient, LlmProvider, LlmRequest } from "../../src/modules/llm/llm.types";
import { MockLlmProvider } from "../../src/modules/llm/providers/mock.provider";
import { ResilientExecutor } from "../../src/modules/llm/resilient-executor";
import { InMemoryUsageStore } from "../../src/modules/llm/usage-store";

/**
 * Review #6: lỗi LLM xảy ra TRONG handler đi qua đúng middleware/filter của production
 * (configureApp) và luôn thành 503 AI_DEGRADED problem+json, không bao giờ 500.
 * Không cần DB: pool `pg` chỉ kết nối khi có truy vấn, fixture không truy vấn DB.
 */
const SECRET = "Tên tôi là Nguyễn Văn An, email an@example.com, CCCD 001203012345";

@Controller("fixture")
class LlmFixtureController {
  constructor(@Inject(LLM_CLIENT) private readonly llm: LlmClient) {}

  @Public()
  @Get("ask")
  async ask(@Query("size") size?: string): Promise<{ text: string }> {
    const prompt = size ? "x".repeat(Number(size)) : SECRET;
    const out = await this.llm.generate({ purpose: "chat", system: "Chỉ dùng ngữ cảnh.", prompt });
    return { text: out.text };
  }
}

/** Như một module tính năng thật (AI-04…): import AiCoreModule để lấy LLM_CLIENT. */
@Module({ imports: [AiCoreModule], controllers: [LlmFixtureController] })
class LlmFixtureModule {}

/** Nhà cung cấp ném lỗi lập trình bất ngờ (không phải HTTP), có lẫn nội dung người dùng. */
class ThrowingProvider implements LlmProvider {
  readonly name = "mock";
  readonly model = "mock-llm";
  generate(request: LlmRequest): Promise<never> {
    return Promise.reject(new TypeError(`cannot read property of undefined: ${request.prompt}`));
  }
}

describe("ai-service HTTP: LLM failures inside a handler → 503 AI_DEGRADED, never 500", () => {
  let app: INestApplication;
  const lines: string[] = [];
  let current: { client: LlmClient; provider: MockLlmProvider; breaker: CircuitBreaker };

  function build(
    opts: { budget?: number; failures?: number; provider?: LlmProvider } = {},
  ): typeof current {
    const logger = createLogger("ai-test", { level: "trace", destination: sink });
    const mock = new MockLlmProvider();
    const provider = opts.provider ?? mock;
    const breaker = new CircuitBreaker({
      failureThreshold: opts.failures ?? 5,
      cooldownMs: 60_000,
    });
    const executor = new ResilientExecutor({
      provider: provider.name,
      model: provider.model,
      timeoutMs: 50,
      dailyTokenBudget: opts.budget ?? 100_000,
      breaker,
      usage: new InMemoryUsageStore(),
      logger,
      retry: { maxRetries: 1, baseDelayMs: 1, maxDelayMs: 2 },
    });
    const client = new ResilientLlmClient(provider, executor, {
      defaultMaxOutputTokens: 128,
      maxInputChars: 1000,
      logger,
    });
    return { client, provider: mock, breaker };
  }

  const sink = new Writable({
    write(chunk: Buffer, _enc, cb) {
      lines.push(chunk.toString("utf8"));
      cb();
    },
  });

  beforeAll(async () => {
    const pair = await generateKeyPair("RS256");
    const env = loadEnv(envSchema, {
      NODE_ENV: "test",
      PORT: "3998",
      // Không bao giờ kết nối trong suite này (fixture không chạm DB).
      DATABASE_URL: "postgresql://ai_user:unused@127.0.0.1:1/ai_db",
      AUTH_ISSUER: "https://identity.test",
      AUTH_AUDIENCE: "ticketing-api",
      AUTH_PUBLIC_KEY_PEM: await exportSPKI(pair.publicKey),
      LLM_PROVIDER: "mock",
    });
    const logger = createLogger("ai-test", { level: "trace", destination: sink });
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.register(env, logger), LlmFixtureModule],
    })
      .overrideProvider(LLM_CLIENT)
      .useValue({
        model: "mock-llm",
        generate: (r: LlmRequest) => current.client.generate(r),
      } satisfies LlmClient)
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app, logger);
    await app.init();
  });

  beforeEach(() => {
    current = build();
  });

  afterAll(async () => {
    await app?.close();
  });

  async function expectDegraded(reason: string): Promise<void> {
    const res = await request(app.getHttpServer())
      .get("/v1/fixture/ask")
      .set("X-Request-Id", `rid-${reason}`);
    expect(res.status).toBe(503);
    expect(res.headers["content-type"]).toContain("application/problem+json");
    expect(res.body).toMatchObject({
      status: 503,
      code: "AI_DEGRADED",
      reason,
      request_id: `rid-${reason}`,
    });
    expect(JSON.stringify(res.body)).not.toMatch(/Nguyễn|an@example|001203012345|\[EMAIL\]/);
  }

  it("happy path → 200 (fixture wiring sanity check)", async () => {
    const res = await request(app.getHttpServer()).get("/v1/fixture/ask").expect(200);
    expect(res.body).toEqual({ text: "[mock] chat" });
  });

  it("provider hangs → 503 LLM_TIMEOUT", async () => {
    current.provider.setBehavior({ kind: "hang" });
    await expectDegraded("LLM_TIMEOUT");
  });

  it("provider 500 (after the bounded retry) → 503 LLM_UNAVAILABLE", async () => {
    current.provider.setBehavior({ kind: "http_error", status: 500 });
    await expectDegraded("LLM_UNAVAILABLE");
    expect(current.provider.calls).toHaveLength(2);
  });

  it("provider 429 → 503 LLM_RATE_LIMITED", async () => {
    current.provider.setBehavior({ kind: "http_error", status: 429 });
    await expectDegraded("LLM_RATE_LIMITED");
  });

  it("provider 400 → 503 LLM_REQUEST_REJECTED (still not 500)", async () => {
    current.provider.setBehavior({ kind: "http_error", status: 400 });
    await expectDegraded("LLM_REQUEST_REJECTED");
  });

  it("unexpected programming error inside the provider → 503 LLM_UNAVAILABLE", async () => {
    current = build({ provider: new ThrowingProvider() });
    await expectDegraded("LLM_UNAVAILABLE");
  });

  it("daily budget exhausted → 503 LLM_BUDGET_EXCEEDED", async () => {
    current = build({ budget: 10 });
    await expectDegraded("LLM_BUDGET_EXCEEDED");
  });

  it("circuit open → 503 LLM_CIRCUIT_OPEN without calling the provider", async () => {
    current = build({ failures: 1 });
    current.provider.setBehavior({ kind: "http_error", status: 503 });
    await expectDegraded("LLM_UNAVAILABLE");
    const calls = current.provider.calls.length;
    await expectDegraded("LLM_CIRCUIT_OPEN");
    expect(current.provider.calls).toHaveLength(calls);
  });

  it("over-long input → 422 AI_INPUT_TOO_LONG (client error, not AI_DEGRADED)", async () => {
    const res = await request(app.getHttpServer()).get("/v1/fixture/ask?size=5000").expect(422);
    expect(res.headers["content-type"]).toContain("application/problem+json");
    expect(res.body).toMatchObject({ status: 422, code: "AI_INPUT_TOO_LONG", max_chars: 1000 });
  });

  it("no log line contains the prompt or PII, whatever the failure (self-contained)", async () => {
    lines.length = 0;
    const failures: Array<() => void> = [
      () => current.provider.setBehavior({ kind: "hang" }),
      () => current.provider.setBehavior({ kind: "http_error", status: 500 }),
      () => current.provider.setBehavior({ kind: "http_error", status: 400 }),
      // Khóa sai/bị thu hồi (provider_fault): đường lỗi riêng, cũng không được log prompt.
      () => current.provider.setBehavior({ kind: "http_error", status: 401 }),
      () => {
        current = build({ provider: new ThrowingProvider() });
      },
    ];
    for (const arrange of failures) {
      current = build();
      arrange();
      await request(app.getHttpServer()).get("/v1/fixture/ask").expect(503);
    }
    const all = lines.join("\n");
    expect(lines.length).toBeGreaterThan(0);
    for (const fragment of ["Nguyễn Văn An", "an@example.com", "001203012345", "cannot read"]) {
      expect(all).not.toContain(fragment);
    }
    expect(all).not.toMatch(/"status":500|"statusCode":500/);
    expect(all).toContain('"failure_kind":"provider_fault"');
  });
});
