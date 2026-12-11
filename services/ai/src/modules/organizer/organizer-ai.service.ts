import { type Logger, ProblemException } from "@ticketing/common";
import { stripControlChars } from "../chat/chat.service";
import type { PromptTemplate } from "../chat/chat-prompt";
import { maskPii, type PiiKind, totalMasked } from "../guardrail/pii";
import { FixedWindowRateLimiter } from "../chat/personal-tools";
import { AiDegradedError } from "../llm/llm.errors";
import type { AiPurpose, LlmClient, LlmResult } from "../llm/llm.types";
import type { CategoryDef } from "../recommend/category";
import type { FinanceStatsClient } from "./finance-client";
import {
  buildDraftPrompt,
  buildSummaryPrompt,
  clampText,
  computeFigures,
  DRAFT_MAX_CHARS,
  type DraftInput,
  draftAllowedNumbers,
  type SalesFigures,
  SUMMARY_MAX_CHARS,
  summaryAllowedNumbers,
  templateDraft,
  templateSummary,
  ungroundedNumbers,
} from "./organizer-drafts";

export type OrganizerAiMode = "LLM" | "TEMPLATE";
/** Lý do dùng bản mẫu: đầu ra bị từ chối hoặc lỗi của lớp LLM (ADR-0026 quyết định 9). */
export type OrganizerAiReason = "UNGROUNDED_NUMBER" | "EMPTY_OUTPUT" | AiDegradedError["reason"];
export type OrganizerAiFeature = "description-draft" | "sales-summary";

export interface OrganizerAiMetricsSink {
  observe(entry: {
    feature: OrganizerAiFeature;
    mode: OrganizerAiMode;
    reason: OrganizerAiReason | null;
  }): void;
}

interface Generated {
  mode: OrganizerAiMode;
  reason: OrganizerAiReason | null;
  text: string;
  model: string | null;
  prompt_version: string | null;
}

export interface DescriptionDraft extends Generated {
  is_draft: true;
  notice: string;
}

export interface SalesSummary extends Generated {
  event_id: string;
  title: string;
  figures: SalesFigures;
  notice: string;
}

export const DRAFT_NOTICE =
  "Bản nháp do AI gợi ý từ tên sự kiện, địa điểm và thể loại. Hãy kiểm tra, sửa và bổ sung trước khi lưu.";
export const SUMMARY_NOTICE =
  "AI chỉ diễn đạt lại số liệu từ hệ thống tài chính; các con số gốc nằm ngay bên dưới.";

export interface OrganizerAiOptions {
  draftPrompt: PromptTemplate;
  summaryPrompt: PromptTemplate;
  limiter: FixedWindowRateLimiter;
  logger: Logger;
  metrics?: OrganizerAiMetricsSink;
  onMasked?: (counts: Record<PiiKind, number>) => void;
}

const DRAFT_MAX_OUTPUT_TOKENS = 600;
const SUMMARY_MAX_OUTPUT_TOKENS = 300;

/**
 * Trợ giúp ban tổ chức (F19, AI-15): nháp mô tả và tóm tắt bán vé. LLM chỉ diễn đạt dữ liệu đưa vào;
 * đầu ra có số không có trong dữ liệu, rỗng, hoặc LLM lỗi thì trả bản mẫu cố định, không ném lỗi AI
 * ra ngoài. Không log đầu vào, đầu ra hay số liệu.
 */
export class OrganizerAiService {
  constructor(
    private readonly llm: LlmClient,
    private readonly finance: FinanceStatsClient,
    private readonly categories: () => Promise<CategoryDef[]>,
    private readonly options: OrganizerAiOptions,
  ) {}

  async draftDescription(
    userId: string,
    raw: { title: string; venue: string; category?: string | undefined },
  ): Promise<DescriptionDraft> {
    let categoryName: string | null = null;
    if (raw.category) {
      const found = (await this.categories()).find((c) => c.slug === raw.category);
      if (!found) throw new ProblemException("UNKNOWN_CATEGORY", 400, "category is not supported");
      categoryName = found.name;
    }
    const input: DraftInput = {
      title: this.clean(raw.title),
      venue: this.clean(raw.venue),
      categoryName,
    };
    if (!input.title || !input.venue) {
      throw new ProblemException("VALIDATION_ERROR", 400, "title and venue must not be blank");
    }
    this.acquire(userId);
    const generated = await this.generate({
      feature: "description-draft",
      prompt: this.options.draftPrompt,
      userPrompt: buildDraftPrompt(input),
      allowed: draftAllowedNumbers(input),
      maxChars: DRAFT_MAX_CHARS,
      maxOutputTokens: DRAFT_MAX_OUTPUT_TOKENS,
      temperature: 0.4,
      template: () => templateDraft(input),
    });
    return { ...generated, is_draft: true, notice: DRAFT_NOTICE };
  }

  async salesSummary(userId: string, accessToken: string, eventId: string): Promise<SalesSummary> {
    this.acquire(userId);
    // Finance kiểm role + tenant bằng JWT của chính organizer: 403/404 đi thẳng ra ngoài.
    const stats = await this.finance.eventStats(accessToken, eventId);
    const figures = computeFigures(stats);
    if (!Object.values(figures).every(Number.isSafeInteger)) {
      throw new ProblemException("FINANCE_UNAVAILABLE", 503, "Chưa đọc được số liệu bán vé");
    }
    const title = this.clean(stats.title);
    const generated = await this.generate({
      feature: "sales-summary",
      prompt: this.options.summaryPrompt,
      userPrompt: buildSummaryPrompt(title, figures),
      allowed: summaryAllowedNumbers(title, figures),
      maxChars: SUMMARY_MAX_CHARS,
      maxOutputTokens: SUMMARY_MAX_OUTPUT_TOKENS,
      temperature: 0,
      template: () => templateSummary(title, figures),
    });
    return {
      ...generated,
      event_id: stats.event_id,
      title: stats.title,
      figures,
      notice: SUMMARY_NOTICE,
    };
  }

  /** Bỏ ký tự điều khiển và che PII MỘT lần ở cửa vào; bản mẫu dự phòng cũng chỉ thấy bản đã che. */
  private clean(text: string): string {
    const masked = maskPii(stripControlChars(text).trim());
    if (totalMasked(masked.counts) > 0) this.options.onMasked?.(masked.counts);
    return masked.text;
  }

  private acquire(userId: string): void {
    if (!this.options.limiter.tryAcquire(userId)) {
      throw new ProblemException("AI_RATE_LIMITED", 429, "Too many AI requests, try again later");
    }
  }

  private async generate(job: {
    feature: OrganizerAiFeature & AiPurpose;
    prompt: PromptTemplate;
    userPrompt: string;
    allowed: number[];
    maxChars: number;
    maxOutputTokens: number;
    temperature: number;
    template: () => string;
  }): Promise<Generated> {
    const fallback = (reason: OrganizerAiReason, llm?: LlmResult): Generated => ({
      mode: "TEMPLATE",
      reason,
      text: job.template(),
      model: llm?.model ?? null,
      prompt_version: llm ? job.prompt.version : null,
    });
    let outcome: Generated;
    try {
      const result = await this.llm.generate({
        purpose: job.feature,
        system: job.prompt.system,
        prompt: job.userPrompt,
        maxOutputTokens: job.maxOutputTokens,
        temperature: job.temperature,
      });
      const text = clampText(stripControlChars(result.text), job.maxChars);
      if (!text) outcome = fallback("EMPTY_OUTPUT", result);
      else if (ungroundedNumbers(text, job.allowed).length > 0) {
        outcome = fallback("UNGROUNDED_NUMBER", result);
      } else {
        outcome = {
          mode: "LLM",
          reason: null,
          text,
          model: result.model,
          prompt_version: job.prompt.version,
        };
      }
    } catch (error: unknown) {
      if (!(error instanceof AiDegradedError)) throw error;
      outcome = fallback(error.reason);
    }
    this.options.metrics?.observe({
      feature: job.feature,
      mode: outcome.mode,
      reason: outcome.reason,
    });
    this.options.logger.info(
      {
        component: "organizer-ai",
        feature: job.feature,
        mode: outcome.mode,
        reason: outcome.reason,
      },
      "organizer ai output",
    );
    return outcome;
  }
}
