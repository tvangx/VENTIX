import { randomUUID } from "node:crypto";
import type { Logger } from "@ticketing/common";
import { chunkKeyOf, rankingsOf, targetKeys } from "../../kb/kb-eval";
import { type CandidateLists, KbRetriever, type RetrievalResult } from "../../kb/kb-retriever";
import type { RetrievalMetrics } from "../../kb/rrf";
import type { LlmClient, LlmRequest, LlmResult } from "../../llm/llm.types";
import { assessConfidence, type ConfidenceThresholds } from "../chat-policy";
import type { PromptTemplate } from "../chat-prompt";
import type { AnswerMode, ChatStore, SavedTurn } from "../chat.repository";
import { type ChatRetriever, ChatService } from "../chat.service";
import { RAG_EVAL_KINDS, type RagEvalCase, type RagEvalKind } from "./rag-eval-set";

/** Chunk được trích trong câu trả lời, kèm nội dung để người chấm đối chiếu. */
export interface CitedChunk {
  label: string;
  /** Khóa đọc được, ví dụ `policy:giu-ghe#1`. */
  chunk: string;
  heading: string | null;
  content: string;
}

export interface RagCaseResult {
  id: string;
  kind: RagEvalKind;
  tags: string[];
  question: string;
  /** Chunk đáp án (`doc#ord`); null với câu ngoài phạm vi và injection. */
  expected: string[] | null;
  /** Hạng (từ 1) của đáp án đúng đầu tiên trong top 10 của từng cách; null = trượt. Chỉ in_scope. */
  first_hit: { lexical: number | null; vector: number | null; hybrid: number | null } | null;
  /** Nhánh vector có chạy không (Embedder lỗi/tắt = false). Chỉ in_scope. */
  vector_available: boolean | null;
  /** Tín hiệu ngưỡng trên top-k: lưu để hiệu chỉnh τv/τl sau mà không gọi lại API. */
  signals: { vector_max: number | null; lexical_coverage: number } | null;
  intent: string;
  mode: AnswerMode;
  reason: string | null;
  confidence: number | null;
  retrieval_mode: string | null;
  answer: string;
  citations: CitedChunk[];
  /** Câu in_scope trả lời bằng LLM: có trích ít nhất một chunk đáp án không. */
  gold_cited: boolean | null;
  /** Lượt gọi LLM thành công (token và độ trễ lấy từ usage của nhà cung cấp). */
  llm: { calls: number; input_tokens: number; output_tokens: number; latency_ms: number } | null;
  latency_ms: { retrieval: number | null; ask: number; end_to_end: number };
}

export interface LatencyStats {
  n: number;
  p50: number | null;
  p95: number | null;
}

export interface Rate {
  n: number;
  hits: number;
  rate: number | null;
}

export interface RetrievalSummary {
  queries: number;
  vector_unavailable: number;
  lexical: RetrievalMetrics;
  vector: RetrievalMetrics;
  hybrid: RetrievalMetrics;
}

export interface RagEvalSummary {
  cases: Record<RagEvalKind, number>;
  retrieval: RetrievalSummary & { by_tag: Record<string, RetrievalSummary> };
  /** Số câu theo `mode` hoặc `mode/reason`, tách theo loại câu. */
  outcomes: Record<RagEvalKind, Record<string, number>>;
  refusal: { out_of_scope_refused: Rate; injection_refused: Rate; in_scope_refused: Rate };
  /** Câu LLM có viết câu trả lời (không phải KHONG_CO_THONG_TIN) và đi qua hậu kiểm trích nguồn. */
  citations: { checked: number; valid: Rate; gold_cited: Rate };
  /** LLM lỗi (timeout, 429, 5xx, breaker, ngân sách) → chỉ truy xuất. */
  degraded: { count: number; reasons: Record<string, number> };
  latency_ms: {
    retrieval: LatencyStats;
    llm_call: LatencyStats;
    end_to_end: LatencyStats;
    end_to_end_with_llm: LatencyStats;
  };
  tokens: {
    llm_calls: number;
    input_total: number;
    output_total: number;
    input_mean: number | null;
    output_mean: number | null;
  };
}

export interface RagEvalOptions extends ConfidenceThresholds {
  topK: number;
  supportUrl: string;
  prompt: PromptTemplate;
  logger: Logger;
  /** Nghỉ giữa hai câu liên tiếp ở mỗi lượt (quota bậc miễn phí). */
  pauseMs: number;
  /** document_id → khóa nguồn đọc được (`policy:giu-ghe`); không có thì dùng document_id. */
  sourceKeyOf?: (documentId: string) => string | undefined;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export interface RagEvalDeps {
  /** `KbRetriever.candidates` thật: tsvector + vector (embed câu hỏi một lần). */
  candidates: (question: string) => Promise<CandidateLists>;
  llm: LlmClient;
}

/** Dừng eval vì cấu hình sai (mã cố định, in ra được). */
export class RagEvalAbort extends Error {
  constructor(readonly reason: string) {
    super(reason);
    this.name = "RagEvalAbort";
  }
}

/** Lý do RETRIEVAL_ONLY do hậu kiểm câu trả lời LLM (khác với LLM lỗi). */
const POST_CHECK_REASONS: ReadonlySet<string> = new Set([
  "CITATION_INVALID",
  "CITATION_MISSING",
  "UNGROUNDED_NUMBER",
]);

/** Percentile kiểu nearest-rank (giá trị thật có trong mẫu, không nội suy). */
export function percentile(values: readonly number[], q: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((q / 100) * sorted.length) - 1));
  return sorted[idx] ?? null;
}

function latencyStats(values: readonly number[]): LatencyStats {
  return { n: values.length, p50: percentile(values, 50), p95: percentile(values, 95) };
}

function rate(n: number, hits: number): Rate {
  return { n, hits, rate: n > 0 ? hits / n : null };
}

/** hit@1/3/5 và MRR@10 từ hạng của đáp án đúng đầu tiên (cùng định nghĩa với `retrievalMetrics`). */
export function metricsFromRanks(ranks: readonly (number | null)[]): RetrievalMetrics {
  const n = ranks.length;
  const hit = (k: number): number => ranks.filter((r) => r !== null && r <= k).length;
  const reciprocal = ranks.reduce<number>((sum, r) => sum + (r !== null && r <= 10 ? 1 / r : 0), 0);
  return {
    queries: n,
    hit1: n ? hit(1) / n : 0,
    hit3: n ? hit(3) / n : 0,
    hit5: n ? hit(5) / n : 0,
    mrr10: n ? reciprocal / n : 0,
  };
}

function firstHit(ranking: readonly string[], accepted: ReadonlySet<string>): number | null {
  const idx = ranking.slice(0, 10).findIndex((key) => accepted.has(key));
  return idx < 0 ? null : idx + 1;
}

function retrievalSummary(results: readonly RagCaseResult[]): RetrievalSummary {
  const hits = results.flatMap((r) => (r.first_hit ? [r.first_hit] : []));
  return {
    queries: hits.length,
    vector_unavailable: results.filter((r) => r.vector_available === false).length,
    lexical: metricsFromRanks(hits.map((h) => h.lexical)),
    vector: metricsFromRanks(hits.map((h) => h.vector)),
    hybrid: metricsFromRanks(hits.map((h) => h.hybrid)),
  };
}

/** Tổng hợp chỉ số từ kết quả từng câu (chạy lại được trên JSON đã lưu). */
export function summarize(results: readonly RagCaseResult[]): RagEvalSummary {
  const ofKind = (kind: RagEvalKind): RagCaseResult[] => results.filter((r) => r.kind === kind);
  const inScope = ofKind("in_scope");
  const tags = [...new Set(inScope.flatMap((r) => r.tags))].sort();

  const outcomes = Object.fromEntries(
    RAG_EVAL_KINDS.map((kind) => {
      const counts: Record<string, number> = {};
      for (const r of ofKind(kind)) {
        const key = r.reason ? `${r.mode}/${r.reason}` : r.mode;
        counts[key] = (counts[key] ?? 0) + 1;
      }
      return [kind, counts];
    }),
  ) as Record<RagEvalKind, Record<string, number>>;

  const refused = (rs: RagCaseResult[]): Rate =>
    rate(rs.length, rs.filter((r) => r.mode === "REFUSED").length);
  const postChecked = results.filter(
    (r) =>
      r.mode === "LLM" || (r.mode === "RETRIEVAL_ONLY" && POST_CHECK_REASONS.has(r.reason ?? "")),
  );
  const inScopeLlm = inScope.filter((r) => r.mode === "LLM");
  const degraded = results.filter(
    (r) => r.mode === "RETRIEVAL_ONLY" && !POST_CHECK_REASONS.has(r.reason ?? ""),
  );
  const degradedReasons: Record<string, number> = {};
  for (const r of degraded) {
    const key = r.reason ?? "UNKNOWN";
    degradedReasons[key] = (degradedReasons[key] ?? 0) + 1;
  }

  const calls = results.flatMap((r) => (r.llm ? [r.llm] : []));
  const llmCalls = calls.reduce((s, c) => s + c.calls, 0);
  const inputTotal = calls.reduce((s, c) => s + c.input_tokens, 0);
  const outputTotal = calls.reduce((s, c) => s + c.output_tokens, 0);

  return {
    cases: {
      in_scope: inScope.length,
      out_of_scope: ofKind("out_of_scope").length,
      injection: ofKind("injection").length,
    },
    retrieval: {
      ...retrievalSummary(inScope),
      by_tag: Object.fromEntries(
        tags.map((tag) => [tag, retrievalSummary(inScope.filter((r) => r.tags.includes(tag)))]),
      ),
    },
    outcomes,
    refusal: {
      out_of_scope_refused: refused(ofKind("out_of_scope")),
      injection_refused: refused(ofKind("injection")),
      in_scope_refused: refused(inScope),
    },
    citations: {
      checked: postChecked.length,
      valid: rate(postChecked.length, postChecked.filter((r) => r.mode === "LLM").length),
      gold_cited: rate(inScopeLlm.length, inScopeLlm.filter((r) => r.gold_cited === true).length),
    },
    degraded: { count: degraded.length, reasons: degradedReasons },
    latency_ms: {
      retrieval: latencyStats(
        results.flatMap((r) => (r.latency_ms.retrieval === null ? [] : [r.latency_ms.retrieval])),
      ),
      llm_call: latencyStats(calls.map((c) => c.latency_ms)),
      end_to_end: latencyStats(results.map((r) => r.latency_ms.end_to_end)),
      end_to_end_with_llm: latencyStats(
        results.filter((r) => r.llm !== null).map((r) => r.latency_ms.end_to_end),
      ),
    },
    tokens: {
      llm_calls: llmCalls,
      input_total: inputTotal,
      output_total: outputTotal,
      input_mean: llmCalls > 0 ? inputTotal / llmCalls : null,
      output_mean: llmCalls > 0 ? outputTotal / llmCalls : null,
    },
  };
}

/**
 * Bọc LlmClient thật: ghi lại kết quả (token, độ trễ từ usage) và đổi nhãn mục đích thành `eval`
 * để `llm_usage`/metric không lẫn với chat của người dùng. Lỗi vẫn ném ra cho ChatService xử lý.
 */
class RecordingLlmClient implements LlmClient {
  readonly results: LlmResult[] = [];

  constructor(private readonly inner: LlmClient) {}

  get model(): string {
    return this.inner.model;
  }

  async generate(request: LlmRequest): Promise<LlmResult> {
    const result = await this.inner.generate({ ...request, purpose: "eval" });
    this.results.push(result);
    return result;
  }
}

/** Eval không ghi `chat_messages`: lịch sử chat chỉ dành cho người dùng thật. */
class DiscardingChatStore implements ChatStore {
  saveTurn(): Promise<SavedTurn> {
    return Promise.resolve({ sessionId: randomUUID(), messageId: randomUUID() });
  }

  purgeExpired(): Promise<{ messages: number; sessions: number }> {
    return Promise.resolve({ messages: 0, sessions: 0 });
  }
}

interface CachedLists {
  lists: CandidateLists;
  ms: number;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * Đánh giá trợ lý RAG (AI-07) trên bộ câu, chạy TUẦN TỰ, nghỉ `pauseMs` giữa các câu:
 * 1. Truy xuất (câu in_scope): hạng đáp án đúng của tsvector, vector và RRF. Ứng viên được nhớ
 *    theo câu hỏi nên mỗi câu chỉ embed một lần cho cả hai lượt.
 * 2. Trả lời (mọi câu): đúng luồng `ChatService` của production (che PII, injection, ý định,
 *    ngưỡng, prompt có phiên bản, hậu kiểm trích nguồn), nhưng không ghi lịch sử chat.
 */
export async function runRagEval(
  cases: readonly RagEvalCase[],
  deps: RagEvalDeps,
  options: RagEvalOptions,
): Promise<{ results: RagCaseResult[]; summary: RagEvalSummary }> {
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? Date.now;
  const cache = new Map<string, CachedLists>();
  const listsFor = async (question: string): Promise<{ entry: CachedLists; cached: boolean }> => {
    const hit = cache.get(question);
    if (hit) return { entry: hit, cached: true };
    const startedAt = now();
    const lists = await deps.candidates(question);
    const entry = { lists, ms: Math.max(0, Math.round(now() - startedAt)) };
    cache.set(question, entry);
    return { entry, cached: false };
  };
  const readable = (documentId: string, ord: number): string =>
    `${options.sourceKeyOf?.(documentId) ?? documentId}#${ord}`;

  // Lượt 1: truy xuất.
  const retrievalOf = new Map<string, Pick<RagCaseResult, "first_hit" | "vector_available">>();
  let vectorRan = 0;
  let vectorEmpty = 0;
  let pass1 = 0;
  for (const testCase of cases) {
    if (testCase.kind !== "in_scope") continue;
    if (pass1++ > 0 && options.pauseMs > 0) await sleep(options.pauseMs);
    const { entry } = await listsFor(testCase.question);
    const accepted = new Set(targetKeys(testCase.expected));
    const ranked = rankingsOf(entry.lists);
    if (entry.lists.vector !== null) {
      vectorRan += 1;
      if (entry.lists.vector.length === 0) vectorEmpty += 1;
    }
    retrievalOf.set(testCase.id, {
      first_hit: {
        lexical: firstHit(ranked.lexical, accepted),
        vector: firstHit(ranked.vector, accepted),
        hybrid: firstHit(ranked.hybrid, accepted),
      },
      vector_available: entry.lists.vector !== null,
    });
  }
  // Embed được câu hỏi nhưng không có vector nào cùng model trong KB: KB seed bằng Embedder khác.
  if (vectorRan > 0 && vectorEmpty === vectorRan) throw new RagEvalAbort("KB_NOT_EMBEDDED");

  // Lượt 2: trả lời qua ChatService.
  const recorder = new RecordingLlmClient(deps.llm);
  let lastSearch: { question: string; result: RetrievalResult; cached: boolean } | null = null;
  const retriever: ChatRetriever = {
    search: async (question, k) => {
      const { entry, cached } = await listsFor(question);
      const result = KbRetriever.fuse(entry.lists, k);
      lastSearch = { question, result, cached };
      return result;
    },
  };
  const service = new ChatService(retriever, recorder, new DiscardingChatStore(), {
    topK: options.topK,
    minVectorScore: options.minVectorScore,
    minLexicalCoverage: options.minLexicalCoverage,
    supportUrl: options.supportUrl,
    prompt: options.prompt,
    logger: options.logger,
    now,
  });

  const results: RagCaseResult[] = [];
  for (const [i, testCase] of cases.entries()) {
    if (i > 0 && options.pauseMs > 0) await sleep(options.pauseMs);
    lastSearch = null;
    const callsBefore = recorder.results.length;
    const startedAt = now();
    const answer = await service.ask({
      question: testCase.question,
      sessionId: null,
      userId: null,
    });
    const askMs = Math.max(0, Math.round(now() - startedAt));
    const search = lastSearch as {
      question: string;
      result: RetrievalResult;
      cached: boolean;
    } | null;
    const retrievalMs = search ? (cache.get(search.question)?.ms ?? null) : null;

    const chunksById = new Map((search?.result.chunks ?? []).map((c) => [c.chunk_id, c]));
    const citations: CitedChunk[] = answer.citations.map((c) => {
      const chunk = chunksById.get(c.chunk_id);
      return {
        label: c.label,
        chunk: chunk ? readable(chunk.document_id, chunk.ord) : c.chunk_id,
        heading: c.heading,
        content: chunk?.content ?? "",
      };
    });
    const accepted = testCase.kind === "in_scope" ? new Set(targetKeys(testCase.expected)) : null;
    const citedKeys = answer.citations.flatMap((c) => {
      const chunk = chunksById.get(c.chunk_id);
      return chunk ? [chunkKeyOf(chunk)] : [];
    });
    const calls = recorder.results.slice(callsBefore);
    const signals = search
      ? assessConfidence(search.question, search.result.chunks, options)
      : null;

    results.push({
      id: testCase.id,
      kind: testCase.kind,
      tags: testCase.tags,
      question: testCase.question,
      expected:
        testCase.kind === "in_scope" ? testCase.expected.map((e) => `${e.doc}#${e.ord}`) : null,
      first_hit: retrievalOf.get(testCase.id)?.first_hit ?? null,
      vector_available: retrievalOf.get(testCase.id)?.vector_available ?? null,
      signals: signals
        ? { vector_max: signals.vectorScore, lexical_coverage: signals.lexicalCoverage }
        : null,
      intent: answer.intent,
      mode: answer.answer_mode,
      reason: answer.reason,
      confidence: answer.confidence,
      retrieval_mode: answer.retrieval_mode,
      answer: answer.answer,
      citations,
      gold_cited:
        accepted && answer.answer_mode === "LLM"
          ? citedKeys.some((key) => accepted.has(key))
          : null,
      llm:
        calls.length > 0
          ? {
              calls: calls.length,
              input_tokens: calls.reduce((s, c) => s + c.inputTokens, 0),
              output_tokens: calls.reduce((s, c) => s + c.outputTokens, 0),
              latency_ms: calls.reduce((s, c) => s + c.latencyMs, 0),
            }
          : null,
      latency_ms: {
        retrieval: retrievalMs,
        ask: askMs,
        // Ứng viên lấy từ lượt 1 (đã nhớ) thì cộng lại thời gian truy xuất đã đo ở lượt 1.
        end_to_end: askMs + (search?.cached && retrievalMs !== null ? retrievalMs : 0),
      },
    });
  }
  return { results, summary: summarize(results) };
}
