import { createLogger } from "@ticketing/common";
import { Writable } from "node:stream";
import { HttpCatalogClient } from "../ingest/catalog-client";
import { CircuitBreaker } from "../llm/circuit-breaker";
import { ResilientLlmClient } from "../llm/llm-client";
import { type MockBehavior, MockLlmProvider } from "../llm/providers/mock.provider";
import { ResilientExecutor } from "../llm/resilient-executor";
import { InMemoryUsageStore } from "../llm/usage-store";
import type { CategoryDef } from "../recommend/category";
import { SearchService } from "./search.service";

/**
 * AI-13: đường chính (LLM → catalog qua HTTP → lọc thể loại) và đường lỗi chính (LLM lỗi → tìm từ
 * khóa, vẫn có kết quả). LlmClient thật bọc Mock; catalog thật với `fetch` giả.
 */
const ROCK_HN = "00000000-0000-4000-8000-000000000001";
const POP_HN = "00000000-0000-4000-8000-000000000002";
const CATEGORIES: CategoryDef[] = [
  { slug: "pop", name: "Pop / V-pop", wikidata_ids: [], keywords: ["pop"] },
  { slug: "rock", name: "Rock", wikidata_ids: [], keywords: ["rock", "nhạc rock"] },
];
const card = (id: string, title: string) => ({
  id,
  title,
  start_at: "2026-12-19T13:00:00Z",
  venue_name: "Cung Văn hóa Hữu nghị",
  min_ticket_price_vnd: 300000,
  venue_address: "Hà Nội",
});

function setup(behavior: MockBehavior, catalogStatus = 200) {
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
  const urls: URL[] = [];
  const fetchFn = (input: string | URL | Request): Promise<Response> => {
    urls.push(new URL(String(input)));
    const body =
      catalogStatus === 200
        ? { items: [card(ROCK_HN, "Rock Hà Nội"), card(POP_HN, "Pop Hà Nội")] }
        : { code: "ERROR" };
    return Promise.resolve(new Response(JSON.stringify(body), { status: catalogStatus }));
  };
  const catalog = new HttpCatalogClient("http://kong:8000", 1000, fetchFn as typeof fetch);
  const service = new SearchService(
    llm,
    catalog,
    {
      categories: () => Promise.resolve(CATEGORIES),
      eventCategories: () =>
        Promise.resolve(
          new Map<string, string | null>([
            [ROCK_HN, "rock"],
            [POP_HN, "pop"],
          ]),
        ),
    },
    {
      prompt: { system: "parse", version: "search-parse.v1+test" },
      logger: silent,
      now: () => new Date("2026-12-15T03:00:00Z"),
    },
  );
  return { service, provider, urls };
}

describe("SearchService", () => {
  it("parses with the LLM, queries the catalog and keeps only the requested category", async () => {
    const { service, urls } = setup({
      kind: "reply",
      text: () =>
        '{"q":"Hà Nội","category":"rock","date_from":"2026-12-19","date_to":"2026-12-20",' +
        '"min_price_vnd":null,"max_price_vnd":500000}',
    });
    const result = await service.search("nhạc rock ở Hà Nội cuối tuần này dưới 500k", 10);

    expect(result).toMatchObject({ mode: "LLM", reason: null, model: "mock-llm" });
    expect(result.items.map((i) => [i.id, i.category_slug])).toEqual([[ROCK_HN, "rock"]]);
    const params = Object.fromEntries(urls[0]?.searchParams ?? []);
    expect(urls[0]?.pathname).toBe("/api/event/v1/events");
    expect(params).toEqual({
      sort: "start_at",
      q: "Hà Nội",
      start_from: "2026-12-19T00:00:00+07:00",
      start_before: "2026-12-21T00:00:00+07:00",
      max_price_vnd: "500000",
      limit: "100",
    });
  });

  it.each<[string, MockBehavior, string]>([
    ["5xx", { kind: "http_error", status: 503 }, "LLM_UNAVAILABLE"],
    ["timeout", { kind: "hang" }, "LLM_TIMEOUT"],
  ])("falls back to keyword search when the LLM fails (%s)", async (_label, behavior, reason) => {
    const { service, urls } = setup(behavior);
    const result = await service.search("nhạc rock ở Hà Nội", 10);

    expect(result).toMatchObject({ mode: "KEYWORD", reason, model: null, prompt_version: null });
    expect(result.filters).toMatchObject({ category: "rock", q: null });
    expect(result.items.map((i) => i.id)).toEqual([ROCK_HN]);
    expect(urls[0]?.searchParams.get("start_from")).toBe("2026-12-15T03:00:00.000Z");
  });

  it("returns no events without calling the catalog when the date range is already over", async () => {
    const { service, urls } = setup({
      kind: "reply",
      text: () => '{"date_from":"2026-11-01","date_to":"2026-11-30"}',
    });
    const result = await service.search("show tháng 11", 10);

    expect(result).toMatchObject({ mode: "LLM", items: [] });
    expect(urls).toHaveLength(0);
  });

  it.each<[number, number | null]>([
    [400, null],
    [503, 503],
  ])(
    "maps catalog HTTP %i to empty results (4xx) or 503 CATALOG_UNAVAILABLE",
    async (status, http) => {
      const { service } = setup({ kind: "http_error", status: 503 }, status);
      const outcome = service.search("nhạc rock", 10);

      if (http === null) await expect(outcome).resolves.toMatchObject({ items: [] });
      else await expect(outcome).rejects.toMatchObject({ code: "CATALOG_UNAVAILABLE" });
    },
  );

  it("masks PII before the keyword fallback reaches the catalog", async () => {
    const { service, urls } = setup({ kind: "http_error", status: 503 });
    await service.search("vé Mỹ Tâm gọi 0912345678", 10);

    const q = urls[0]?.searchParams.get("q") ?? "";
    expect(q).toContain("Mỹ Tâm");
    expect(q).not.toContain("0912345678");
  });
});
