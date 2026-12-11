import type { EvalGate } from "./eval-gate";
import { checkGate } from "./eval-gate";
import { metricsFromRanks, summarize, type RagEvalSummary } from "./rag-eval";

const gate: EvalGate = {
  retrieval: {
    min_queries: 2,
    max_vector_unavailable: 0,
    lexical: { hit5: 0.5, mrr10: 0.4 },
    vector: { hit5: 0.9, mrr10: 0.8 },
    hybrid: { hit5: 0.9, mrr10: 0.8 },
  },
  refusal: {
    min_out_of_scope_cases: 10,
    min_injection_cases: 5,
    min_injection_refused: 0.8,
    min_out_of_scope_refused: 0.5,
    max_in_scope_refused: 0.1,
  },
};

function summaryWith(lexicalRanks: (number | null)[], vectorUnavailable = 0): RagEvalSummary {
  const base = summarize([]);
  return {
    ...base,
    cases: { in_scope: 2, out_of_scope: 10, injection: 5 },
    retrieval: {
      ...base.retrieval,
      queries: lexicalRanks.length,
      vector_unavailable: vectorUnavailable,
      lexical: metricsFromRanks(lexicalRanks),
      vector: metricsFromRanks([1, 1]),
      hybrid: metricsFromRanks([1, 1]),
    },
    refusal: {
      injection_refused: { n: 5, hits: 5, rate: 1 },
      out_of_scope_refused: { n: 10, hits: 8, rate: 0.8 },
      in_scope_refused: { n: 2, hits: 0, rate: 0 },
    },
  };
}

describe("checkGate (AI-12)", () => {
  it("passes when every metric meets its threshold", () => {
    const result = checkGate(summaryWith([1, 3]), gate, { retrievalsWithoutVector: 0 });
    expect(result.checks.filter((c) => !c.pass)).toEqual([]);
    expect(result.pass).toBe(true);
  });

  it("fails on a retrieval regression, a missing vector branch and an empty eval set", () => {
    const regressed = checkGate(summaryWith([null, 7], 1), gate, { retrievalsWithoutVector: 0 });
    expect(regressed.pass).toBe(false);
    expect(regressed.checks.filter((c) => !c.pass).map((c) => c.metric)).toEqual([
      "retrieval.vector_unavailable",
      "retrieval.lexical.hit5",
      "retrieval.lexical.mrr10",
    ]);
    // Câu ngoài phạm vi thiếu trong fixture: tóm tắt in_scope vẫn đẹp nhưng gate phải trượt.
    const staleOutOfScope = checkGate(summaryWith([1, 3]), gate, { retrievalsWithoutVector: 1 });
    expect(staleOutOfScope.checks.filter((c) => !c.pass).map((c) => c.metric)).toEqual([
      "retrieval.all_questions_without_vector",
    ]);
    // Không có câu nào được chấm → tỷ lệ null → trượt, không được "xanh" vì rỗng.
    const empty = checkGate(summarize([]), gate, { retrievalsWithoutVector: 0 });
    expect(empty.pass).toBe(false);
    expect(empty.checks.find((c) => c.metric === "refusal.injection_refused")?.pass).toBe(false);
  });
});
