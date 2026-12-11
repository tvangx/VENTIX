import { type Logger, ProblemException } from "@ticketing/common";
import { stripControlChars } from "../chat/chat.service";
import type { PromptTemplate } from "../chat/chat-prompt";
import {
  type CatalogCard,
  CatalogRejectedError,
  type CatalogSearch,
  CatalogUnavailableError,
} from "../ingest/catalog-client";
import { maskPii, type PiiKind, totalMasked } from "../guardrail/pii";
import { AiDegradedError } from "../llm/llm.errors";
import type { LlmClient, LlmResult } from "../llm/llm.types";
import type { CategoryDef } from "../recommend/category";
import {
  buildSearchPrompt,
  isEmptyTimeRange,
  keywordFilters,
  type ParseRejection,
  type SearchFilters,
  toCatalogQuery,
  validateLlmFilters,
  vnToday,
} from "./search-filters";

/** Thể loại cho tìm kiếm: danh mục + thể loại của từng sự kiện đang hiện (ai_db, AI-03). */
export interface SearchCategorySource {
  categories(): Promise<CategoryDef[]>;
  /** event ref_id (id bên event-service) → slug thể loại, chỉ sự kiện chưa ẩn/hủy. */
  eventCategories(): Promise<Map<string, string | null>>;
}

export type SearchMode = "LLM" | "KEYWORD";

export interface SearchMetricsSink {
  observe(entry: { mode: SearchMode; reason: string | null; latencyMs: number }): void;
}

export interface SearchServiceOptions {
  prompt: PromptTemplate;
  logger: Logger;
  metrics?: SearchMetricsSink;
  onMasked?: (counts: Record<PiiKind, number>) => void;
  now?: () => Date;
}

/** Kết quả tách bộ lọc; `usage` chỉ có khi LLM đã trả lời (eval dùng để đo token/độ trễ). */
export interface ParsedSearch {
  mode: SearchMode;
  /** null khi LLM trả bộ lọc hợp lệ; còn lại là mã lý do dùng tìm từ khóa. */
  reason: ParseRejection | AiDegradedError["reason"] | null;
  filters: SearchFilters;
  model: string | null;
  prompt_version: string | null;
  usage: { input_tokens: number; output_tokens: number; latency_ms: number } | null;
}

export interface SearchResultItem {
  id: string;
  title: string;
  start_at: string;
  venue_name: string;
  min_ticket_price_vnd: number | null;
  category_slug: string | null;
}

export interface SearchResult extends Omit<ParsedSearch, "usage"> {
  items: SearchResultItem[];
}

/** Số thẻ lấy từ catalog khi cần lọc thể loại ở phía AI (trần `limit` của catalog). */
export const CATALOG_PAGE_LIMIT = 100;

/**
 * Tìm kiếm ngôn ngữ tự nhiên (UC-06, AI-13). LLM chỉ tách câu thành bộ lọc; zod và hậu kiểm chặn bộ
 * lọc bịa. LLM lỗi, hết ngân sách hoặc trả sai thì dùng tìm từ khóa, không ném lỗi AI ra ngoài
 * (ADR-0026 quyết định 9). Không log câu tìm kiếm.
 */
export class SearchService {
  private readonly now: () => Date;

  constructor(
    private readonly llm: LlmClient,
    private readonly catalog: CatalogSearch,
    private readonly categorySource: SearchCategorySource,
    private readonly options: SearchServiceOptions,
  ) {
    this.now = options.now ?? (() => new Date());
  }

  /** Chỉ tách bộ lọc (dùng chung cho API và `eval:search`). `query` đã bỏ ký tự điều khiển. */
  async parse(query: string, now: Date, categories: CategoryDef[]): Promise<ParsedSearch> {
    const fallback = (
      reason: ParsedSearch["reason"],
      llm: Pick<ParsedSearch, "model" | "prompt_version" | "usage"> = {
        model: null,
        prompt_version: null,
        usage: null,
      },
    ): ParsedSearch => ({
      mode: "KEYWORD",
      reason,
      filters: keywordFilters(query, categories),
      ...llm,
    });

    let result: LlmResult;
    try {
      result = await this.llm.generate({
        purpose: "search-parse",
        system: this.options.prompt.system,
        prompt: buildSearchPrompt(query, vnToday(now), categories),
        temperature: 0,
      });
    } catch (error: unknown) {
      if (error instanceof AiDegradedError) return fallback(error.reason);
      throw error;
    }
    const llm = {
      model: result.model,
      prompt_version: this.options.prompt.version,
      usage: {
        input_tokens: result.inputTokens,
        output_tokens: result.outputTokens,
        latency_ms: result.latencyMs,
      },
    };
    const outcome = validateLlmFilters(result.text, query, new Set(categories.map((c) => c.slug)));
    if (!outcome.ok) return fallback(outcome.reason, llm);
    return { mode: "LLM", reason: null, filters: outcome.filters, ...llm };
  }

  async search(rawQuery: string, k: number): Promise<SearchResult> {
    const startedAt = Date.now();
    const cleaned = stripControlChars(rawQuery).trim();
    if (!cleaned) throw new ProblemException("VALIDATION_ERROR", 400, "query must not be blank");
    // Che MỘT lần ở cửa vào: LLM, hậu kiểm, từ khóa dự phòng và tham số catalog (có thể nằm trong
    // access log của Kong/event) chỉ thấy bản đã che.
    const masked = maskPii(cleaned);
    if (totalMasked(masked.counts) > 0) this.options.onMasked?.(masked.counts);
    const query = masked.text;
    const now = this.now();
    const categories = await this.categorySource.categories();
    const parsed = await this.parse(query, now, categories);
    const items = await this.execute(parsed.filters, now, k);
    const latencyMs = Date.now() - startedAt;

    this.options.metrics?.observe({ mode: parsed.mode, reason: parsed.reason, latencyMs });
    this.options.logger.info(
      {
        component: "search",
        mode: parsed.mode,
        reason: parsed.reason,
        // Chỉ tên trường có giá trị, không ghi giá trị (có thể lặp lại chữ người dùng gõ).
        filters: Object.entries(parsed.filters)
          .filter(([, value]) => value !== null)
          .map(([key]) => key),
        results: items.length,
        latency_ms: latencyMs,
      },
      "search parsed",
    );
    return {
      mode: parsed.mode,
      reason: parsed.reason,
      filters: parsed.filters,
      model: parsed.model,
      prompt_version: parsed.prompt_version,
      items,
    };
  }

  /** Gọi catalog; có thể loại thì lấy giao với sự kiện cùng thể loại trong ai_db. */
  private async execute(filters: SearchFilters, now: Date, k: number): Promise<SearchResultItem[]> {
    const limit = filters.category ? CATALOG_PAGE_LIMIT : k;
    const query = toCatalogQuery(filters, now, limit);
    // Khoảng ngày đã qua (người dùng hỏi tháng trước, hoặc LLM chọn nhầm năm): không có sự kiện nào.
    if (isEmptyTimeRange(query)) return [];
    let cards: CatalogCard[];
    try {
      cards = await this.catalog.searchEvents({ ...query });
    } catch (error: unknown) {
      // 4xx: tham số bị catalog từ chối, không phải catalog sập. Trả rỗng và ghi mã để điều tra.
      if (error instanceof CatalogRejectedError) {
        this.options.logger.warn(
          { component: "search", catalog_status: error.status },
          "catalog rejected search parameters",
        );
        return [];
      }
      if (error instanceof CatalogUnavailableError) {
        throw new ProblemException("CATALOG_UNAVAILABLE", 503, "Event catalog is unavailable");
      }
      throw error;
    }
    const categoryOf = await this.categorySource.eventCategories();
    return cards
      .filter((card) => !filters.category || categoryOf.get(card.id) === filters.category)
      .slice(0, k)
      .map((card) => ({
        id: card.id,
        title: card.title,
        start_at: card.start_at,
        venue_name: card.venue_name,
        min_ticket_price_vnd: card.min_ticket_price_vnd,
        category_slug: categoryOf.get(card.id) ?? null,
      }));
  }
}
