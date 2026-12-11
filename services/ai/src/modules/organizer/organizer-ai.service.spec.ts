import { createLogger, ProblemException } from "@ticketing/common";
import { Writable } from "node:stream";
import { FixedWindowRateLimiter } from "../chat/personal-tools";
import { CircuitBreaker } from "../llm/circuit-breaker";
import { ResilientLlmClient } from "../llm/llm-client";
import { type MockBehavior, MockLlmProvider } from "../llm/providers/mock.provider";
import { ResilientExecutor } from "../llm/resilient-executor";
import { InMemoryUsageStore } from "../llm/usage-store";
import { HttpFinanceStatsClient } from "./finance-client";
import { OrganizerAiService } from "./organizer-ai.service";

/**
 * AI-15: đầu ra nháp/tóm tắt (LLM thật bọc Mock), kiểm số, finance gọi bằng JWT của organizer qua
 * `fetch` giả, và đường lỗi chính (LLM treo → bản mẫu, không 500).
 */
const EVENT_ID = "00000000-0000-4000-8000-0000000000e1";
const ORGANIZER = "00000000-0000-4000-8000-0000000000a1";
const STATS = {
  event_id: EVENT_ID,
  title: "Mùa Đông 2026",
  sales: [
    { ticket_class_id: "00000000-0000-4000-8000-0000000000c1", sold: 100, revenue_vnd: "30000000" },
    { ticket_class_id: "00000000-0000-4000-8000-0000000000c2", sold: 20, revenue_vnd: "6000000" },
  ],
  revenue: [
    { category: "TICKET", gross_vnd: "36000000", net_vnd: "32727273", vat_vnd: "3272727" },
    { category: "MERCH", gross_vnd: "1200000", net_vnd: "1090909", vat_vnd: "109091" },
  ],
};

function setup(behavior: MockBehavior, financeStatus = 200) {
  const silent = createLogger("ai-test", {
    level: "silent",
    destination: new Writable({ write: (_c, _e, cb) => cb() }),
  });
  const provider = new MockLlmProvider(behavior);
  const executor = new ResilientExecutor({
    provider: provider.name,
    model: provider.model,
    timeoutMs: 50,
    dailyTokenBudget: 100_000,
    breaker: new CircuitBreaker({ failureThreshold: 5, cooldownMs: 30_000 }),
    usage: new InMemoryUsageStore(),
    logger: silent,
    retry: { maxRetries: 0, baseDelayMs: 10, maxDelayMs: 10 },
  });
  const llm = new ResilientLlmClient(provider, executor, {
    defaultMaxOutputTokens: 512,
    maxInputChars: 24_000,
    logger: silent,
  });
  const calls: { url: string; auth: string | null }[] = [];
  const fetchFn = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    calls.push({ url: String(input), auth: new Headers(init?.headers).get("authorization") });
    const body = financeStatus === 200 ? STATS : { code: "TENANT_MISMATCH" };
    return Promise.resolve(new Response(JSON.stringify(body), { status: financeStatus }));
  };
  const service = new OrganizerAiService(
    llm,
    new HttpFinanceStatsClient("http://kong:8000", 1000, fetchFn as typeof fetch),
    () => Promise.resolve([{ slug: "pop", name: "Pop / V-pop", wikidata_ids: [], keywords: [] }]),
    {
      draftPrompt: { system: "draft", version: "description-draft.v1+test" },
      summaryPrompt: { system: "summary", version: "sales-summary.v1+test" },
      limiter: new FixedWindowRateLimiter(5, 60_000),
      logger: silent,
    },
  );
  return { service, provider, calls };
}

const DRAFT_INPUT = { title: "Mùa Đông 2026", venue: "Nhà hát Hòa Bình", category: "pop" };

describe("OrganizerAiService.draftDescription", () => {
  it("returns the LLM draft, always flagged as a draft", async () => {
    const { service, provider } = setup({
      kind: "reply",
      text: () => "Mùa Đông 2026 là đêm nhạc pop ấm áp.\n\nHẹn gặp bạn tại Nhà hát Hòa Bình.",
    });
    const draft = await service.draftDescription(ORGANIZER, DRAFT_INPUT);

    expect(draft).toMatchObject({ mode: "LLM", reason: null, is_draft: true, model: "mock-llm" });
    expect(draft.text).toContain("Nhà hát Hòa Bình");
    expect(provider.calls[0]?.prompt).toContain("<category>Pop / V-pop</category>");
  });

  it.each([
    ["digits", "Vé chỉ từ 300.000 VND, mở cửa 19h."],
    ["a number word", "Hàng nghìn khán giả sẽ cùng hòa giọng tại Nhà hát Hòa Bình."],
  ])("falls back to the template when the draft invents a number (%s)", async (_label, reply) => {
    const { service } = setup({ kind: "reply", text: () => reply });
    const draft = await service.draftDescription(ORGANIZER, DRAFT_INPUT);

    expect(draft).toMatchObject({ mode: "TEMPLATE", reason: "UNGROUNDED_NUMBER", is_draft: true });
    expect(draft.text).not.toMatch(/300|nghìn/);
  });

  it("returns the template instead of an error when the LLM times out", async () => {
    const { service } = setup({ kind: "hang" });
    const draft = await service.draftDescription(ORGANIZER, DRAFT_INPUT);

    expect(draft).toMatchObject({ mode: "TEMPLATE", reason: "LLM_TIMEOUT", model: null });
    expect(draft.text).toContain("Mùa Đông 2026");
  });
});

describe("OrganizerAiService.salesSummary", () => {
  it("calls finance with the organizer JWT and fills the LLM placeholders with finance figures", async () => {
    const { service, calls } = setup({
      kind: "reply",
      text: () =>
        "{title} đã bán {tickets_sold} vé. Doanh thu gộp {gross_vnd}, trong đó từ vé " +
        "{ticket_gross_vnd} VND và merch {merch_gross_vnd}. Sau VAT {vat_vnd}, doanh thu thuần là {net_vnd}.",
    });
    const summary = await service.salesSummary(ORGANIZER, "org-jwt", EVENT_ID);

    expect(calls).toEqual([
      {
        url: `http://kong:8000/api/finance/v1/organizer/events/${EVENT_ID}/stats`,
        auth: "Bearer org-jwt",
      },
    ]);
    expect(summary).toMatchObject({ mode: "LLM", reason: null });
    expect(summary.text).toBe(
      "Mùa Đông 2026 đã bán 120 vé. Doanh thu gộp 37.200.000 VND, trong đó từ vé 36.000.000 VND " +
        "và merch 1.200.000 VND. Sau VAT 3.381.818 VND, doanh thu thuần là 33.818.182 VND.",
    );
    expect(summary.figures).toEqual({
      tickets_sold: 120,
      ticket_gross_vnd: 36_000_000,
      merch_gross_vnd: 1_200_000,
      gross_vnd: 37_200_000,
      net_vnd: 33_818_182,
      vat_vnd: 3_381_818,
    });
  });

  it.each<[string, string, string]>([
    [
      "a digit written by the LLM",
      "Đã bán 125 vé, doanh thu gộp {gross_vnd}.",
      "UNGROUNDED_NUMBER",
    ],
    ["a number word", "Doanh thu gộp gần bốn mươi triệu.", "UNGROUNDED_NUMBER"],
    ["gross labelled as net", "Doanh thu thuần là {gross_vnd}.", "MISLABELED_FIGURE"],
    ["an unknown placeholder", "Giá vé trung bình {avg_price}.", "INVALID_PLACEHOLDER"],
  ])("falls back to the template on %s", async (_label, reply, reason) => {
    const { service } = setup({ kind: "reply", text: () => reply });
    const summary = await service.salesSummary(ORGANIZER, "org-jwt", EVENT_ID);

    expect(summary).toMatchObject({ mode: "TEMPLATE", reason });
    expect(summary.text).toContain("120 vé");
    expect(summary.text).toContain("37.200.000 VND");
  });

  it("passes finance 403 through (event of another organizer) without calling the LLM", async () => {
    const { service, provider } = setup({ kind: "reply" }, 403);
    const outcome = service.salesSummary(ORGANIZER, "org-jwt", EVENT_ID);

    await expect(outcome).rejects.toBeInstanceOf(ProblemException);
    await expect(outcome).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    expect(provider.calls).toHaveLength(0);
  });
});
