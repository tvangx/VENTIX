import { Writable } from "node:stream";
import { createLogger } from "@ticketing/common";
import { CircuitBreaker } from "./circuit-breaker";
import { ResilientLlmClient } from "./llm-client";
import {
  AiDegradedError,
  LlmBudgetExceededError,
  LlmCircuitOpenError,
  AiInputTooLongError,
  LlmRateLimitedError,
  LlmRequestRejectedError,
  LlmTimeoutError,
  LlmUnavailableError,
  ProviderHttpError,
} from "./llm.errors";
import { MockLlmProvider } from "./providers/mock.provider";
import { ResilientExecutor } from "./resilient-executor";
import { InMemoryUsageStore, UsageStore } from "./usage-store";

const SECRET_PROMPT = "Hoàn tiền thế nào? Email tôi là alice@example.com, sđt 0912345678";

function capturingLogger(): { logger: ReturnType<typeof createLogger>; lines: string[] } {
  const lines: string[] = [];
  const sink = new Writable({
    write(chunk: Buffer, _enc, cb) {
      lines.push(chunk.toString("utf8"));
      cb();
    },
  });
  return { logger: createLogger("ai-test", { level: "trace", destination: sink }), lines };
}

function setup(
  overrides: {
    budget?: number;
    timeoutMs?: number;
    failures?: number;
    cooldownMs?: number;
    usage?: UsageStore;
    maxRetries?: number;
    maxInputChars?: number;
  } = {},
) {
  let clock = Date.UTC(2026, 11, 10, 8, 0, 0);
  const now = () => clock;
  const advance = (ms: number) => {
    clock += ms;
  };
  const { logger, lines } = capturingLogger();
  const usage = overrides.usage ?? new InMemoryUsageStore(now);
  const breaker = new CircuitBreaker({
    failureThreshold: overrides.failures ?? 3,
    cooldownMs: overrides.cooldownMs ?? 30_000,
    now,
  });
  const provider = new MockLlmProvider();
  const sleeps: number[] = [];
  const executor = new ResilientExecutor({
    provider: provider.name,
    model: provider.model,
    timeoutMs: overrides.timeoutMs ?? 200,
    dailyTokenBudget: overrides.budget ?? 100_000,
    breaker,
    usage,
    logger,
    now,
    retry: { maxRetries: overrides.maxRetries ?? 0, baseDelayMs: 100, maxDelayMs: 1000 },
    random: () => 0.5,
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
  });
  const masked: Array<Record<string, number>> = [];
  const client = new ResilientLlmClient(provider, executor, {
    defaultMaxOutputTokens: 256,
    maxInputChars: overrides.maxInputChars ?? 10_000,
    logger,
    onMasked: (c) => masked.push(c),
  });
  return { client, provider, breaker, usage, lines, advance, masked, sleeps, executor };
}

const ask = (prompt = "Chính sách hoàn tiền?") => ({
  purpose: "eval" as const,
  system: "Chỉ trả lời từ ngữ cảnh.",
  prompt,
});

describe("ResilientLlmClient (Mock)", () => {
  it("returns the mock answer with tokens and latency, and records usage", async () => {
    const { client, usage } = setup();
    const result = await client.generate(ask());
    expect(result.text).toBe("[mock] eval");
    expect(result.model).toBe("mock-llm");
    expect(result.inputTokens).toBeGreaterThan(0);
    expect(result.outputTokens).toBeGreaterThan(0);
    expect((usage as InMemoryUsageStore).records).toEqual([
      expect.objectContaining({ status: "OK", purpose: "eval" as const, provider: "mock" }),
    ]);
  });

  it("masks PII before the provider sees the prompt", async () => {
    const { client, provider, masked } = setup();
    await client.generate(ask(SECRET_PROMPT));
    const sent = provider.calls[0]?.prompt ?? "";
    expect(sent).toContain("[EMAIL]");
    expect(sent).toContain("[PHONE]");
    expect(sent).not.toContain("alice@example.com");
    expect(sent).not.toContain("0912345678");
    expect(masked).toEqual([{ email: 1, phone: 1, id_number: 0, name: 0 }]);
  });

  it("caps maxOutputTokens at the configured ceiling", async () => {
    const { client, provider } = setup();
    await client.generate({ ...ask(), maxOutputTokens: 100_000 });
    expect(provider.calls[0]?.maxOutputTokens).toBe(256);
  });

  it("never writes the prompt (raw or masked) or the answer to logs", async () => {
    const { client, provider, lines } = setup();
    provider.setBehavior({ kind: "reply", text: () => "CÂU-TRẢ-LỜI-BÍ-MẬT" });
    await client.generate(ask(SECRET_PROMPT));
    provider.setBehavior({ kind: "http_error", status: 500 });
    await expect(client.generate(ask(SECRET_PROMPT))).rejects.toBeInstanceOf(LlmUnavailableError);
    const all = lines.join("\n");
    expect(lines.length).toBeGreaterThan(0);
    for (const fragment of [
      "Hoàn tiền thế nào",
      "alice@example.com",
      "0912345678",
      "[EMAIL]",
      "CÂU-TRẢ-LỜI",
    ]) {
      expect(all).not.toContain(fragment);
    }
  });

  describe("timeout", () => {
    it("aborts a hanging provider and throws LlmTimeoutError (503 AI_DEGRADED)", async () => {
      const { client, provider, usage } = setup({ timeoutMs: 50 });
      provider.setBehavior({ kind: "hang" });
      const error = await client.generate(ask()).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(LlmTimeoutError);
      expect((error as AiDegradedError).getStatus()).toBe(503);
      expect((error as AiDegradedError).code).toBe("AI_DEGRADED");
      expect((usage as InMemoryUsageStore).records.at(-1)).toMatchObject({
        status: "TIMEOUT",
        errorCode: "LLM_TIMEOUT",
      });
    });

    it("lets a slow-but-in-time answer through", async () => {
      const { client, provider } = setup({ timeoutMs: 500 });
      provider.setBehavior({ kind: "reply", delayMs: 20 });
      await expect(client.generate(ask())).resolves.toMatchObject({ text: "[mock] eval" });
    });
  });

  it("maps provider 429 to LlmRateLimitedError and 5xx to LlmUnavailableError", async () => {
    const { client, provider } = setup({ failures: 10 });
    provider.setBehavior({ kind: "http_error", status: 429 });
    await expect(client.generate(ask())).rejects.toBeInstanceOf(LlmRateLimitedError);
    provider.setBehavior({ kind: "http_error", status: 503 });
    await expect(client.generate(ask())).rejects.toBeInstanceOf(LlmUnavailableError);
  });

  describe("circuit breaker", () => {
    it("opens after N consecutive failures and rejects without calling the provider", async () => {
      const { client, provider, breaker, usage } = setup({ failures: 3 });
      provider.setBehavior({ kind: "http_error", status: 500 });
      for (let i = 0; i < 3; i += 1) {
        await expect(client.generate(ask())).rejects.toBeInstanceOf(LlmUnavailableError);
      }
      expect(breaker.state).toBe("open");
      const callsBefore = provider.calls.length;
      await expect(client.generate(ask())).rejects.toBeInstanceOf(LlmCircuitOpenError);
      expect(provider.calls.length).toBe(callsBefore);
      expect((usage as InMemoryUsageStore).records.at(-1)).toMatchObject({
        status: "REJECTED",
        errorCode: "LLM_CIRCUIT_OPEN",
      });
    });

    it("a success resets the consecutive-failure count", async () => {
      const { client, provider, breaker } = setup({ failures: 2 });
      provider.setBehavior({ kind: "http_error", status: 500 });
      await expect(client.generate(ask())).rejects.toThrow();
      provider.setBehavior({ kind: "reply" });
      await client.generate(ask());
      provider.setBehavior({ kind: "http_error", status: 500 });
      await expect(client.generate(ask())).rejects.toThrow();
      expect(breaker.state).toBe("closed");
    });

    it("half-open after cooldown: a successful trial closes the circuit", async () => {
      const { client, provider, breaker, advance } = setup({ failures: 1, cooldownMs: 1000 });
      provider.setBehavior({ kind: "http_error", status: 500 });
      await expect(client.generate(ask())).rejects.toThrow();
      expect(breaker.state).toBe("open");
      advance(1000);
      expect(breaker.state).toBe("half_open");
      provider.setBehavior({ kind: "reply" });
      await client.generate(ask());
      expect(breaker.state).toBe("closed");
    });

    it("half-open: a failed trial re-opens the circuit for another cooldown", async () => {
      const { client, provider, breaker, advance } = setup({ failures: 1, cooldownMs: 1000 });
      provider.setBehavior({ kind: "http_error", status: 500 });
      await expect(client.generate(ask())).rejects.toThrow();
      advance(1000);
      await expect(client.generate(ask())).rejects.toBeInstanceOf(LlmUnavailableError);
      expect(breaker.state).toBe("open");
      advance(999);
      await expect(client.generate(ask())).rejects.toBeInstanceOf(LlmCircuitOpenError);
    });

    it("half-open admits only one trial at a time", async () => {
      const { client, provider, advance } = setup({ failures: 1, cooldownMs: 1000 });
      provider.setBehavior({ kind: "http_error", status: 500 });
      await expect(client.generate(ask())).rejects.toThrow();
      advance(1000);
      provider.setBehavior({ kind: "reply", delayMs: 30 });
      const results = await Promise.allSettled([client.generate(ask()), client.generate(ask())]);
      expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
      const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
      expect(rejected.reason).toBeInstanceOf(LlmCircuitOpenError);
    });
  });

  describe("daily token budget", () => {
    it("rejects before calling the provider when the estimate would exceed the cap", async () => {
      // system+prompt ≈ 13 token + maxOutput 256 → ~269 > 200
      const { client, provider, usage } = setup({ budget: 200 });
      await expect(client.generate(ask())).rejects.toBeInstanceOf(LlmBudgetExceededError);
      expect(provider.calls).toHaveLength(0);
      expect((usage as InMemoryUsageStore).records.at(-1)).toMatchObject({
        status: "REJECTED",
        errorCode: "LLM_BUDGET_EXCEEDED",
      });
    });

    it("counts tokens already spent today and resets at 00:00 UTC", async () => {
      // Ước lượng một lượt ask() ≈ 13 (system+prompt) + 256 (maxOutput) = 269 ≤ 400: tự nó qua.
      const { client, usage, advance } = setup({ budget: 400 });
      await expect(client.generate(ask())).resolves.toBeDefined();
      // Hôm nay đã tiêu thêm 200 token (lượt khác) → 200 + ~16 đã dùng + 269 > 400.
      await usage.record({
        purpose: "smoke",
        provider: "mock",
        model: "mock-llm",
        status: "OK",
        inputTokens: 150,
        outputTokens: 50,
        tokensEstimated: false,
        latencyMs: 1,
      });
      await expect(client.generate(ask())).rejects.toBeInstanceOf(LlmBudgetExceededError);
      advance(24 * 3600 * 1000); // sang ngày UTC mới: mức dùng hôm qua không còn tính
      await expect(client.generate(ask())).resolves.toBeDefined();
    });

    it("budget rejection does not hold the half-open trial slot", async () => {
      const usage = new InMemoryUsageStore();
      const { client, provider, breaker, advance } = setup({
        failures: 1,
        cooldownMs: 10,
        budget: 300,
        usage,
      });
      provider.setBehavior({ kind: "http_error", status: 500 });
      await expect(client.generate(ask())).rejects.toThrow();
      advance(10);
      await expect(client.generate(ask("x".repeat(4000)))).rejects.toBeInstanceOf(
        LlmBudgetExceededError,
      );
      expect(breaker.state).toBe("half_open");
      provider.setBehavior({ kind: "reply" });
      await expect(client.generate(ask())).resolves.toBeDefined();
    });

    it("fails closed when usage cannot be read", async () => {
      const broken: UsageStore = {
        tokensUsedSince: () => Promise.reject(new Error("db down")),
        record: () => Promise.resolve(),
      };
      const { client, provider } = setup({ usage: broken });
      await expect(client.generate(ask())).rejects.toBeInstanceOf(LlmUnavailableError);
      expect(provider.calls).toHaveLength(0);
    });

    it("a failing usage write does not fail an answered call", async () => {
      const flaky: UsageStore = {
        tokensUsedSince: () => Promise.resolve(0),
        record: () => Promise.reject(new Error("insert failed")),
      };
      const { client } = setup({ usage: flaky });
      await expect(client.generate(ask())).resolves.toMatchObject({ text: "[mock] eval" });
    });
  });
  describe("failure classification (review #2)", () => {
    it("4xx caused by a bad request does NOT count toward the circuit breaker", async () => {
      const { client, provider, breaker } = setup({ failures: 2 });
      provider.setBehavior({ kind: "http_error", status: 400 });
      for (let i = 0; i < 5; i += 1) {
        const error = await client.generate(ask()).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(LlmRequestRejectedError);
        expect((error as AiDegradedError).getStatus()).toBe(503);
      }
      expect(breaker.state).toBe("closed");
      expect(provider.calls).toHaveLength(5);
    });

    it.each([500, 502, 503, 429])(
      "provider status %p counts toward the breaker",
      async (status) => {
        const { client, provider, breaker } = setup({ failures: 2 });
        provider.setBehavior({ kind: "http_error", status });
        await expect(client.generate(ask())).rejects.toBeInstanceOf(AiDegradedError);
        await expect(client.generate(ask())).rejects.toBeInstanceOf(AiDegradedError);
        expect(breaker.state).toBe("open");
      },
    );

    it("network errors (status 0) count toward the breaker", async () => {
      const { client, provider, breaker } = setup({ failures: 1 });
      provider.setBehavior({ kind: "http_error", status: 0 });
      await expect(client.generate(ask())).rejects.toBeInstanceOf(LlmUnavailableError);
      expect(breaker.state).toBe("open");
    });

    it("a 4xx half-open trial releases the slot without closing or re-opening", async () => {
      const { client, provider, breaker, advance } = setup({ failures: 1, cooldownMs: 1000 });
      provider.setBehavior({ kind: "http_error", status: 500 });
      await expect(client.generate(ask())).rejects.toThrow();
      advance(1000);
      provider.setBehavior({ kind: "http_error", status: 400 });
      await expect(client.generate(ask())).rejects.toBeInstanceOf(LlmRequestRejectedError);
      expect(breaker.state).toBe("half_open");
      provider.setBehavior({ kind: "reply" });
      await client.generate(ask());
      expect(breaker.state).toBe("closed");
    });
  });

  describe("provider/config faults (review lần chạy 2, N2)", () => {
    it.each([401, 402, 403, 404])(
      "status %p opens the breaker after the threshold and is never retried",
      async (status) => {
        const { client, provider, breaker, sleeps } = setup({ failures: 2, maxRetries: 3 });
        provider.setBehavior({ kind: "http_error", status });
        await expect(client.generate(ask())).rejects.toBeInstanceOf(LlmUnavailableError);
        await expect(client.generate(ask())).rejects.toBeInstanceOf(LlmUnavailableError);
        expect(provider.calls).toHaveLength(2);
        expect(sleeps).toHaveLength(0);
        expect(breaker.state).toBe("open");
        await expect(client.generate(ask())).rejects.toBeInstanceOf(LlmCircuitOpenError);
        expect(provider.calls).toHaveLength(2);
      },
    );

    it("400 flagged as a config fault (invalid key, failed_precondition) opens the breaker", async () => {
      const { client, provider, breaker } = setup({ failures: 1 });
      provider.generate = () => Promise.reject(new ProviderHttpError(400, true));
      await expect(client.generate(ask())).rejects.toBeInstanceOf(LlmUnavailableError);
      expect(breaker.state).toBe("open");
    });

    it("408 is transient and retried", async () => {
      const { client, provider } = setup({ maxRetries: 1 });
      provider.enqueue({ kind: "http_error", status: 408 });
      await expect(client.generate(ask())).resolves.toMatchObject({ text: "[mock] eval" });
      expect(provider.calls).toHaveLength(2);
    });
  });

  describe("concurrent calls cannot overspend the daily budget (review lần chạy 2, N4)", () => {
    it("two parallel calls near the cap: only one reaches the provider", async () => {
      // mỗi lượt ước lượng ≈ 269; trần 400 → chỉ đủ một lượt dù cả hai cùng đọc mức dùng = 0
      const { client, provider } = setup({ budget: 400 });
      provider.setBehavior({ kind: "reply", delayMs: 20 });
      const results = await Promise.allSettled([client.generate(ask()), client.generate(ask())]);
      expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
      const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
      expect(rejected.reason).toBeInstanceOf(LlmBudgetExceededError);
      expect(provider.calls).toHaveLength(1);
    });

    it("the reservation is released after the call, success or failure", async () => {
      const { client, provider } = setup({ budget: 300 });
      provider.setBehavior({ kind: "http_error", status: 500 });
      await expect(client.generate(ask())).rejects.toBeInstanceOf(LlmUnavailableError);
      provider.setBehavior({ kind: "reply" });
      await expect(client.generate(ask())).resolves.toBeDefined();
      // lượt OK đã ghi ~16 token thật; lượt tiếp vẫn còn chỗ (16 + 269 ≤ 300)
      await expect(client.generate(ask())).resolves.toBeDefined();
    });
  });

  describe("timeout charges the budget (review #3)", () => {
    it("records estimated input + max output tokens on timeout", async () => {
      const { client, provider, usage } = setup({ timeoutMs: 20 });
      provider.setBehavior({ kind: "hang" });
      await expect(client.generate(ask())).rejects.toBeInstanceOf(LlmTimeoutError);
      const rec = (usage as InMemoryUsageStore).records.at(-1);
      expect(rec).toMatchObject({ status: "TIMEOUT", outputTokens: 256, tokensEstimated: true });
      expect(rec?.inputTokens).toBeGreaterThan(0);
    });

    it("repeated timeouts exhaust the daily budget", async () => {
      // mỗi lượt ≈ 13 + 256 = 269; trần 600 → lượt thứ 3 bị từ chối vì ngân sách
      const { client, provider } = setup({ timeoutMs: 20, budget: 600, failures: 10 });
      provider.setBehavior({ kind: "hang" });
      await expect(client.generate(ask())).rejects.toBeInstanceOf(LlmTimeoutError);
      await expect(client.generate(ask())).rejects.toBeInstanceOf(LlmTimeoutError);
      await expect(client.generate(ask())).rejects.toBeInstanceOf(LlmBudgetExceededError);
      expect(provider.calls).toHaveLength(2);
    });
  });

  describe("bounded retry with backoff + jitter (review #8)", () => {
    it("retries a transient 503 and succeeds, sleeping with jittered backoff", async () => {
      const { client, provider, usage, sleeps, breaker } = setup({ maxRetries: 2, failures: 1 });
      provider.enqueue({ kind: "http_error", status: 503 }, { kind: "http_error", status: 429 });
      await expect(client.generate(ask())).resolves.toMatchObject({ text: "[mock] eval" });
      expect(provider.calls).toHaveLength(3);
      // random()=0.5 → floor(0.5 * min(1000, 100*2^(n-1)))
      expect(sleeps).toEqual([50, 100]);
      expect((usage as InMemoryUsageStore).records.map((r) => r.status)).toEqual([
        "ERROR",
        "ERROR",
        "OK",
      ]);
      // các lần thử trong cùng một lượt chỉ tính MỘT kết quả cho breaker
      expect(breaker.state).toBe("closed");
    });

    it("gives up after maxRetries and counts one breaker failure", async () => {
      const { client, provider, breaker, sleeps } = setup({ maxRetries: 2, failures: 2 });
      provider.setBehavior({ kind: "http_error", status: 500 });
      await expect(client.generate(ask())).rejects.toBeInstanceOf(LlmUnavailableError);
      expect(provider.calls).toHaveLength(3);
      expect(sleeps).toHaveLength(2);
      expect(breaker.state).toBe("closed");
      await expect(client.generate(ask())).rejects.toBeInstanceOf(LlmUnavailableError);
      expect(breaker.state).toBe("open");
    });

    it("does not retry a 4xx request error", async () => {
      const { client, provider, sleeps } = setup({ maxRetries: 3 });
      provider.setBehavior({ kind: "http_error", status: 400 });
      await expect(client.generate(ask())).rejects.toBeInstanceOf(LlmRequestRejectedError);
      expect(provider.calls).toHaveLength(1);
      expect(sleeps).toHaveLength(0);
    });

    it("does not retry a timeout", async () => {
      const { client, provider, sleeps } = setup({ maxRetries: 3, timeoutMs: 20 });
      provider.setBehavior({ kind: "hang" });
      await expect(client.generate(ask())).rejects.toBeInstanceOf(LlmTimeoutError);
      expect(provider.calls).toHaveLength(1);
      expect(sleeps).toHaveLength(0);
    });

    it("stops retrying when the budget is used up meanwhile", async () => {
      // Lần kiểm đầu thấy 0 token; trước lần retry, lượt khác đã tiêu hết trần.
      let reads = 0;
      const usage: UsageStore = {
        tokensUsedSince: () => Promise.resolve(reads++ === 0 ? 0 : 1_000_000),
        record: () => Promise.resolve(),
      };
      const { client, provider, sleeps } = setup({ maxRetries: 3, usage });
      provider.setBehavior({ kind: "http_error", status: 503 });
      await expect(client.generate(ask())).rejects.toBeInstanceOf(LlmUnavailableError);
      expect(provider.calls).toHaveLength(1);
      expect(sleeps).toHaveLength(0);
    });

    it("backoff delay is capped by maxDelayMs and uses full jitter", () => {
      const { executor } = setup({ maxRetries: 3 });
      expect(executor.backoffDelay(1)).toBe(50);
      expect(executor.backoffDelay(2)).toBe(100);
      expect(executor.backoffDelay(10)).toBe(500);
    });
  });

  describe("input length cap (review #7)", () => {
    it("counts characters AFTER NFKC, so expanding characters cannot bypass the cap", async () => {
      const { client, provider } = setup({ maxInputChars: 1000 });
      // 100 ký tự gốc (dưới trần), NFKC nở thành 1800
      const error = await client.generate(ask("ﷺ".repeat(100))).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(AiInputTooLongError);
      expect(provider.calls).toHaveLength(0);
    });

    it("placeholders longer than the PII they replace do not push a valid input over the cap", async () => {
      // Input đúng bằng trần; sau che mỗi CMND 9 số thành "[ID_NUMBER]" 11 ký tự (dài hơn số gốc).
      const prompt = "cmnd 123456789, ".repeat(4) + "còn vé không?";
      const { client, provider } = setup({ maxInputChars: 24 + prompt.length });
      await expect(client.generate(ask(prompt))).resolves.toBeDefined();
      expect(provider.calls[0].prompt).toContain("[ID_NUMBER]");
      expect(provider.calls[0].system.length + provider.calls[0].prompt.length).toBeGreaterThan(
        24 + prompt.length,
      );
    });

    it("rejects an over-long prompt with 422 AI_INPUT_TOO_LONG before any provider call", async () => {
      const { client, provider, usage } = setup({ maxInputChars: 200 });
      const error = await client.generate(ask("x".repeat(500))).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(AiInputTooLongError);
      expect((error as AiInputTooLongError).getStatus()).toBe(422);
      expect(provider.calls).toHaveLength(0);
      expect((usage as InMemoryUsageStore).records).toHaveLength(0);
    });
  });

  it("rejects an unknown purpose label at runtime", async () => {
    const { client } = setup();
    await expect(
      client.generate({ ...ask(), purpose: "free text" as unknown as "eval" }),
    ).rejects.toThrow(/unknown AI purpose/);
  });
});
