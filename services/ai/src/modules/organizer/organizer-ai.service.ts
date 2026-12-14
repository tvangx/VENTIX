import { type Logger, ProblemException } from "@ticketing/common";
import { stripControlChars } from "../chat/chat.service";
import type { PromptTemplate } from "../chat/chat-prompt";
import { FixedWindowRateLimiter } from "../chat/personal-tools";
import { looksLikeInjection } from "../guardrail/injection";
import { maskPii, type PiiKind, totalMasked } from "../guardrail/pii";
import { AiDegradedError } from "../llm/llm.errors";
import type { AiPurpose, LlmClient, LlmResult } from "../llm/llm.types";
import type { CategoryDef } from "../recommend/category";
import {
  buildDraftPrompt,
  clampText,
  DRAFT_MAX_CHARS,
  draftHasUngroundedNumber,
  type DraftInput,
  type DraftRejection,
  stripLeakedDraftTags,
  templateDraft,
} from "./organizer-drafts";

export type OrganizerAiMode = "LLM" | "TEMPLATE";
/** Lý do dùng bản mẫu: đầu ra/đầu vào bị từ chối hoặc lỗi của lớp LLM (ADR-0026 quyết định 9). */
export type OrganizerAiReason = DraftRejection | "EMPTY_OUTPUT" | AiDegradedError["reason"];

/** Kết quả hậu kiểm đầu ra LLM: văn bản trả ra hoặc lý do từ chối. */
type Checked = { ok: true; text: string } | { ok: false; reason: DraftRejection };
export type OrganizerAiFeature = "description-draft";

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

export const DRAFT_NOTICE =
  "Bản nháp do AI gợi ý từ thông tin sự kiện và yêu cầu bạn nhập. Hãy kiểm tra, sửa và bổ sung trước khi lưu.";

export interface OrganizerAiOptions {
  draftPrompt: PromptTemplate;
  limiter: FixedWindowRateLimiter;
  logger: Logger;
  metrics?: OrganizerAiMetricsSink;
  onMasked?: (counts: Record<PiiKind, number>) => void;
}

const DRAFT_MAX_OUTPUT_TOKENS = 900;

/**
 * Trợ giúp ban tổ chức (F19, AI-15): nháp mô tả sự kiện theo tên, địa điểm và yêu cầu tự do của
 * ban tổ chức. LLM chỉ diễn đạt dữ liệu đưa vào; yêu cầu chứa dấu hiệu prompt injection, đầu ra có
 * số không có trong dữ liệu, rỗng, hoặc LLM lỗi thì trả bản mẫu cố định, không ném lỗi AI ra ngoài.
 * Không log đầu vào hay đầu ra.
 */
export class OrganizerAiService {
  constructor(
    private readonly llm: LlmClient,
    private readonly categories: () => Promise<CategoryDef[]>,
    private readonly options: OrganizerAiOptions,
  ) {}

  async draftDescription(
    userId: string,
    raw: {
      title: string;
      venue: string;
      category?: string | undefined;
      prompt?: string | undefined;
      style_prompt?: string | undefined;
    },
  ): Promise<DescriptionDraft> {
    let categoryName: string | null = null;
    if (raw.category) {
      const found = (await this.categories()).find((c) => c.slug === raw.category);
      if (!found) throw new ProblemException("UNKNOWN_CATEGORY", 400, "category is not supported");
      categoryName = found.name;
    }
    const rawUserPrompt = raw.prompt ?? raw.style_prompt;
    const cleanedPrompt = rawUserPrompt ? this.clean(rawUserPrompt) : "";
    const input: DraftInput = {
      title: this.clean(raw.title),
      venue: this.clean(raw.venue),
      categoryName,
      userPrompt: cleanedPrompt || null,
    };
    if (!input.title || !input.venue) {
      throw new ProblemException("VALIDATION_ERROR", 400, "title and venue must not be blank");
    }
    this.acquire(userId);
    if (
      looksLikeInjection(input.title) ||
      looksLikeInjection(input.venue) ||
      (input.userPrompt !== null &&
        input.userPrompt !== undefined &&
        looksLikeInjection(input.userPrompt))
    ) {
      const outcome: Generated = {
        mode: "TEMPLATE",
        reason: "INJECTION_SUSPECTED",
        text: templateDraft(input),
        model: null,
        prompt_version: null,
      };
      this.observe("description-draft", outcome);
      return { ...outcome, is_draft: true, notice: DRAFT_NOTICE };
    }
    const generated = await this.generate({
      feature: "description-draft",
      prompt: this.options.draftPrompt,
      userPrompt: buildDraftPrompt(input),
      check: (text) =>
        draftHasUngroundedNumber(text, input)
          ? { ok: false, reason: "UNGROUNDED_NUMBER" }
          : { ok: true, text },
      maxChars: DRAFT_MAX_CHARS,
      maxOutputTokens: DRAFT_MAX_OUTPUT_TOKENS,
      temperature: 0.5,
      template: () => templateDraft(input),
    });
    return { ...generated, is_draft: true, notice: DRAFT_NOTICE };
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

  private observe(feature: OrganizerAiFeature, outcome: Generated): void {
    this.options.metrics?.observe({
      feature,
      mode: outcome.mode,
      reason: outcome.reason,
    });
    this.options.logger.info(
      {
        component: "organizer-ai",
        feature,
        mode: outcome.mode,
        reason: outcome.reason,
      },
      "organizer ai output",
    );
  }

  private async generate(job: {
    feature: OrganizerAiFeature & AiPurpose;
    prompt: PromptTemplate;
    userPrompt: string;
    check: (text: string) => Checked;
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
      const text = clampText(stripLeakedDraftTags(stripControlChars(result.text)), job.maxChars);
      const checked: Checked | null = text ? job.check(text) : null;
      if (!checked) outcome = fallback("EMPTY_OUTPUT", result);
      else if (!checked.ok) outcome = fallback(checked.reason, result);
      else {
        outcome = {
          mode: "LLM",
          reason: null,
          text: checked.text,
          model: result.model,
          prompt_version: job.prompt.version,
        };
      }
    } catch (error: unknown) {
      if (!(error instanceof AiDegradedError)) throw error;
      outcome = fallback(error.reason);
    }
    this.observe(job.feature, outcome);
    return outcome;
  }
}
