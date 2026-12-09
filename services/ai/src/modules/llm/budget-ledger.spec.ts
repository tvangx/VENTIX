import { Writable } from "node:stream";
import { createLogger } from "@ticketing/common";
import { MockEmbeddingBackend, ResilientEmbedder } from "../embedding/embedder";
import { BudgetLedger } from "./budget-ledger";
import { CircuitBreaker } from "./circuit-breaker";
import { ResilientLlmClient } from "./llm-client";
import { LlmBudgetExceededError, LlmUnavailableError } from "./llm.errors";
import { MockLlmProvider } from "./providers/mock.provider";
import { ResilientExecutor } from "./resilient-executor";
import { InMemoryUsageStore, UsageRecord, UsageStore } from "./usage-store";

const silent = createLogger("ai-test", {
  level: "silent",
  destination: new Writable({ write: (_c, _e, cb) => cb() }),
});

function executorFor(
  name: string,
  ledger: BudgetLedger,
  usage: UsageStore,
  breaker = new CircuitBreaker({ failureThreshold: 3, cooldownMs: 30_000 }),
  maxRetries = 0,
): ResilientExecutor {
  return new ResilientExecutor({
    provider: name,
    model: `${name}-model`,
    timeoutMs: 500,
    dailyTokenBudget: ledger.budget,
    ledger,
    breaker,
    usage,
    logger: silent,
    retry: { maxRetries, baseDelayMs: 1, maxDelayMs: 1 },
    sleep: () => Promise.resolve(),
  });
}

describe("BudgetLedger: one daily cap shared by LLM and embedding (review lần chạy 3, N-C)", () => {
  it("parallel LLM + embedding calls near the cap: only one reaches its provider", async () => {
    const usage = new InMemoryUsageStore();
    const ledger = new BudgetLedger({ dailyTokenBudget: 300, usage });
    const llmProvider = new MockLlmProvider({ kind: "reply", delayMs: 20 });
    const llm = new ResilientLlmClient(llmProvider, executorFor("llm", ledger, usage), {
      defaultMaxOutputTokens: 256,
      maxInputChars: 10_000,
      logger: silent,
    });
    const backend = new MockEmbeddingBackend(8);
    const embedder = new ResilientEmbedder(backend, executorFor("emb", ledger, usage), 8, {
      maxBatch: 10,
      maxInputChars: 10_000,
    });

    // LLM ≈ 13 + 256 = 269 token; embedding ≈ 200 token. Mỗi bên một mình đều vừa trần 300.
    const results = await Promise.allSettled([
      llm.generate({ purpose: "chat", system: "Chỉ dùng ngữ cảnh.", prompt: "Hoàn tiền?" }),
      embedder.embed(["x".repeat(800)], "kb-index"),
    ]);

    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(LlmBudgetExceededError);
    expect(llmProvider.calls.length + backend.calls.length).toBe(1);
    expect(ledger.reservedTokens).toBe(0);
  });
});

/** UsageStore có lượt đọc chậm: ảnh chụp lấy NGAY khi bắt đầu đọc, trả về sau khi `open()`. */
class SlowSnapshotStore implements UsageStore {
  readonly records: UsageRecord[] = [];
  private gate: (() => void) | null = null;
  blockNextRead = false;

  tokensUsedSince(): Promise<number> {
    const snapshot = this.records.reduce((sum, r) => sum + r.inputTokens + r.outputTokens, 0);
    if (!this.blockNextRead) return Promise.resolve(snapshot);
    this.blockNextRead = false;
    return new Promise((resolve) => {
      this.gate = () => resolve(snapshot);
    });
  }

  open(): void {
    this.gate?.();
  }

  record(entry: UsageRecord): Promise<void> {
    this.records.push(entry);
    return Promise.resolve();
  }
}

describe("BudgetLedger: stale usage snapshot (review lần chạy 3, N-D)", () => {
  it("counts tokens released while a read was in flight, so the stale snapshot cannot overspend", async () => {
    const usage = new SlowSnapshotStore();
    const ledger = new BudgetLedger({ dailyTokenBudget: 1000, usage });

    // A giữ 600 rồi chạy.
    expect(await ledger.tryReserve(600)).toBe(true);
    // B bắt đầu đọc: ảnh chụp DB = 0 (A chưa ghi), lượt đọc treo.
    usage.blockNextRead = true;
    const b = ledger.tryReserve(600);
    // A xong: ghi llm_usage 600 rồi nhả chỗ, trong lúc B vẫn đang đọc.
    await usage.record({
      purpose: "chat",
      provider: "mock",
      model: "m",
      status: "OK",
      inputTokens: 300,
      outputTokens: 300,
      tokensEstimated: false,
      latencyMs: 1,
    });
    ledger.release(600);
    usage.open();

    // Ảnh chụp cũ (0) + chỗ giữ (0) + 600 vẫn vừa trần 1000 nếu bỏ quên A → phải bị từ chối.
    expect(await b).toBe(false);
  });

  it("forgets released entries once no older read is in flight (no permanent double count)", async () => {
    const usage = new InMemoryUsageStore();
    const ledger = new BudgetLedger({ dailyTokenBudget: 1000, usage });
    expect(await ledger.tryReserve(600)).toBe(true);
    await usage.record({
      purpose: "chat",
      provider: "mock",
      model: "m",
      status: "OK",
      inputTokens: 100,
      outputTokens: 0,
      tokensEstimated: false,
      latencyMs: 1,
    });
    ledger.release(600);
    // Lượt đọc mới thấy đúng 100 token đã ghi, không cộng thêm 600 đã nhả.
    expect(await ledger.tryReserve(900)).toBe(true);
    ledger.release(900);
    expect(ledger.reservedTokens).toBe(0);
  });
});

describe("retry budget check never strands the breaker permit (review lần chạy 3, N-E)", () => {
  it("usage store failing during the retry check still settles a half-open trial", async () => {
    let clock = 0;
    const now = (): number => clock;
    let reads = 0;
    let failReads = false;
    const usage: UsageStore = {
      tokensUsedSince: () => {
        reads += 1;
        return failReads && reads % 2 === 0
          ? Promise.reject(new Error("db down"))
          : Promise.resolve(0);
      },
      record: () => Promise.resolve(),
    };
    const breaker = new CircuitBreaker({ failureThreshold: 1, cooldownMs: 1000, now });
    const ledger = new BudgetLedger({ dailyTokenBudget: 100_000, usage, now });
    const executor = executorFor("llm", ledger, usage, breaker, 2);
    const provider = new MockLlmProvider({ kind: "http_error", status: 503 });
    const client = new ResilientLlmClient(provider, executor, {
      defaultMaxOutputTokens: 16,
      maxInputChars: 1000,
      logger: silent,
    });
    const ask = { purpose: "chat" as const, system: "s", prompt: "p" };

    await expect(client.generate(ask)).rejects.toBeInstanceOf(LlmUnavailableError);
    expect(breaker.state).toBe("open");

    // Half-open: lượt thử lỗi 503, rồi đọc mức dùng ở nhánh retry ném lỗi.
    clock += 1000;
    failReads = true;
    reads = 0;
    await expect(client.generate(ask)).rejects.toBeInstanceOf(LlmUnavailableError);
    // Vé thử đã được trả (thất bại → mở lại), không kẹt ở half-open.
    expect(breaker.state).toBe("open");
    expect(ledger.reservedTokens).toBe(0);

    // Sau cooldown, nhà cung cấp hồi phục → lượt thử mới được vào và đóng mạch.
    clock += 1000;
    failReads = false;
    provider.setBehavior({ kind: "reply" });
    await expect(client.generate(ask)).resolves.toMatchObject({ text: "[mock] chat" });
    expect(breaker.state).toBe("closed");
  });
});
