import type { CategoryDef } from "../recommend/category";
import { keywordFilters, toCatalogQuery, validateLlmFilters } from "./search-filters";

/** AI-13: bộ lọc từ LLM chỉ được nhận khi qua zod và hậu kiểm chống bịa. */
const CATEGORIES: CategoryDef[] = [
  { slug: "pop", name: "Pop / V-pop", wikidata_ids: [], keywords: ["nhạc pop", "pop"] },
  { slug: "rock", name: "Rock", wikidata_ids: [], keywords: ["rock", "nhạc rock"] },
];
const SLUGS = new Set(CATEGORIES.map((c) => c.slug));
const QUERY = "nhạc rock ở Hà Nội cuối tuần này dưới 500k";

describe("validateLlmFilters", () => {
  it("accepts grounded JSON (even fenced) and converts it to catalog parameters", () => {
    const text =
      '```json\n{"q":"ha noi","category":"rock","date_from":"2026-12-19","date_to":"2026-12-20",' +
      '"min_price_vnd":null,"max_price_vnd":500000}\n```';
    const outcome = validateLlmFilters(text, QUERY, SLUGS);
    expect(outcome).toEqual({
      ok: true,
      filters: {
        q: "ha noi",
        category: "rock",
        date_from: "2026-12-19",
        date_to: "2026-12-20",
        min_price_vnd: null,
        max_price_vnd: 500000,
      },
    });
    if (!outcome.ok) return;
    const now = new Date("2026-12-15T03:00:00Z");
    expect(toCatalogQuery(outcome.filters, now, 100)).toEqual({
      q: "ha noi",
      start_from: "2026-12-19T00:00:00+07:00",
      start_before: "2026-12-21T00:00:00+07:00",
      max_price_vnd: 500000,
      limit: 100,
    });
  });

  it.each([
    ["not JSON", "Xin lỗi, tôi không hiểu", "INVALID_JSON"],
    ["unknown key", '{"q":null,"city":"Hà Nội"}', "SCHEMA_MISMATCH"],
    ["invented category", '{"category":"kpop"}', "UNKNOWN_CATEGORY"],
    ["keyword not in the query", '{"q":"Sơn Tùng M-TP"}', "UNGROUNDED_KEYWORD"],
    ["reversed price range", '{"min_price_vnd":800000,"max_price_vnd":500000}', "INVALID_RANGE"],
  ])("rejects %s", (_label, text, reason) => {
    expect(validateLlmFilters(text, QUERY, SLUGS)).toEqual({ ok: false, reason });
  });
});

describe("keywordFilters", () => {
  it("uses the keyword category rule, else the whole query as keyword", () => {
    expect(keywordFilters(QUERY, CATEGORIES)).toMatchObject({ category: "rock", q: null });
    expect(keywordFilters("  Mỹ Tâm   Đà Lạt ", CATEGORIES)).toMatchObject({
      category: null,
      q: "Mỹ Tâm Đà Lạt",
    });
  });
});
