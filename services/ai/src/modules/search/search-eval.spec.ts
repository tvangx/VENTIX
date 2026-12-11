import { compareFilters, loadSearchEvalCases, summarizeMatches } from "./search-eval";
import { EMPTY_FILTERS } from "./search-filters";

/** AI-13: số đo độ khớp bộ lọc (tiêu chí xong) phải tính đúng trên bộ câu thật của repo. */
describe("search filter match", () => {
  it("scores each field group and the exact match rate", () => {
    const expected = {
      ...EMPTY_FILTERS,
      q: "Hà Nội",
      category: "rock",
      date_from: "2026-12-19",
      date_to: "2026-12-20",
    };
    const keywordOnly = compareFilters(expected, { ...EMPTY_FILTERS, q: "ha  noi" });
    const perfect = compareFilters(expected, { ...expected });
    expect(keywordOnly).toEqual({ q: true, category: false, dates: false, prices: true });

    expect(summarizeMatches([keywordOnly, perfect])).toEqual({
      cases: 2,
      fields: { q: 1, category: 0.5, dates: 0.5, prices: 1 },
      exact: 0.5,
    });
  });

  it("loads the 30-question synthetic set", () => {
    const cases = loadSearchEvalCases();
    expect(cases).toHaveLength(30);
    expect(new Set(cases.map((c) => c.id)).size).toBe(30);
  });
});
