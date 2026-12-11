import { Controller, Get, Injectable, NestMiddleware, Res } from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import { HttpMetrics } from "@ticketing/common";
import { SERVICE_NAME } from "../service.constants";
import { Public } from "@ticketing/auth-guard";
import type { NextFunction, Request, Response } from "express";
import { Counter, Histogram, Registry, collectDefaultMetrics } from "prom-client";
import type {
  FeedbackChange,
  FeedbackMetricsSink,
  FeedbackRating,
} from "../modules/chat/chat-feedback.service";
import type { ChatMetricsSink } from "../modules/chat/chat.service";
import type { PiiKind } from "../modules/guardrail/pii";
import type { ExecutionMetricsSink } from "../modules/llm/resilient-executor";
import type { OrganizerAiMetricsSink } from "../modules/organizer/organizer-ai.service";
import type { SearchMetricsSink } from "../modules/search/search.service";

/** Metric cho lớp AI (dashboard ở AI-12). Nhãn chỉ là giá trị hữu hạn, không chứa dữ liệu người dùng. */
export class AiMetrics implements ExecutionMetricsSink {
  private readonly calls: Counter<"provider" | "purpose" | "status" | "reason">;
  private readonly tokens: Counter<"provider" | "direction">;
  private readonly latency: Histogram<"provider" | "purpose">;
  private readonly piiMasked: Counter<"kind">;

  constructor(registry: Registry) {
    this.calls = new Counter({
      name: "ai_provider_calls_total",
      help: "AI provider calls (LLM and embedding) by outcome",
      labelNames: ["provider", "purpose", "status", "reason"],
      registers: [registry],
    });
    this.tokens = new Counter({
      name: "ai_provider_tokens_total",
      help: "Tokens sent to / received from AI providers",
      labelNames: ["provider", "direction"],
      registers: [registry],
    });
    this.latency = new Histogram({
      name: "ai_provider_latency_seconds",
      help: "Latency of successful AI provider calls",
      labelNames: ["provider", "purpose"],
      buckets: [0.1, 0.25, 0.5, 1, 2, 4, 8, 16],
      registers: [registry],
    });
    this.piiMasked = new Counter({
      name: "ai_pii_masked_total",
      help: "PII spans masked before reaching an AI provider",
      labelNames: ["kind"],
      registers: [registry],
    });
  }

  observe(entry: Parameters<ExecutionMetricsSink["observe"]>[0]): void {
    this.calls.inc({
      provider: entry.provider,
      purpose: entry.purpose,
      status: entry.status,
      reason: entry.reason ?? "",
    });
    if (entry.status !== "OK") return;
    this.tokens.inc({ provider: entry.provider, direction: "input" }, entry.inputTokens);
    this.tokens.inc({ provider: entry.provider, direction: "output" }, entry.outputTokens);
    this.latency.observe(
      { provider: entry.provider, purpose: entry.purpose },
      entry.latencyMs / 1000,
    );
  }

  countMasked(counts: Record<PiiKind, number>): void {
    for (const [kind, n] of Object.entries(counts)) if (n > 0) this.piiMasked.inc({ kind }, n);
  }
}

/** Kết quả chat RAG (AI-06): tỷ lệ từ chối/chỉ truy xuất cho dashboard AI-12. Nhãn là mã hữu hạn. */
export class ChatMetrics implements ChatMetricsSink, FeedbackMetricsSink {
  private readonly answers: Counter<"intent" | "mode" | "reason">;
  private readonly latency: Histogram<"mode">;
  private readonly ratings: Counter<"rating" | "change">;

  constructor(registry: Registry) {
    this.answers = new Counter({
      name: "ai_chat_answers_total",
      help: "Chat answers by intent, answer mode and reason code",
      labelNames: ["intent", "mode", "reason"],
      registers: [registry],
    });
    this.latency = new Histogram({
      name: "ai_chat_latency_seconds",
      help: "End-to-end chat answer latency (retrieval + LLM), excluding storage",
      labelNames: ["mode"],
      buckets: [0.05, 0.1, 0.25, 0.5, 1, 2, 4, 8, 16],
      registers: [registry],
    });
    this.ratings = new Counter({
      name: "ai_chat_feedback_total",
      help: "Chat answer rating transitions (AI-12): change=new (first rating) or switch (flipped)",
      labelNames: ["rating", "change"],
      registers: [registry],
    });
  }

  observe(entry: Parameters<ChatMetricsSink["observe"]>[0]): void {
    this.answers.inc({ intent: entry.intent, mode: entry.mode, reason: entry.reason ?? "" });
    this.latency.observe({ mode: entry.mode }, entry.latencyMs / 1000);
  }

  feedback(rating: FeedbackRating, change: FeedbackChange): void {
    this.ratings.inc({ rating, change });
  }
}

/** Tìm kiếm ngôn ngữ tự nhiên (AI-13): tỷ lệ phải dùng tìm từ khóa theo lý do. Nhãn là mã hữu hạn. */
export class SearchMetrics implements SearchMetricsSink {
  private readonly parses: Counter<"mode" | "reason">;
  private readonly latency: Histogram<"mode">;

  constructor(registry: Registry) {
    this.parses = new Counter({
      name: "ai_search_parse_total",
      help: "Natural-language searches by mode (LLM or KEYWORD fallback) and reason code",
      labelNames: ["mode", "reason"],
      registers: [registry],
    });
    this.latency = new Histogram({
      name: "ai_search_latency_seconds",
      help: "Natural-language search latency (LLM parse + catalog)",
      labelNames: ["mode"],
      buckets: [0.05, 0.1, 0.25, 0.5, 1, 2, 4, 8, 16],
      registers: [registry],
    });
  }

  observe(entry: Parameters<SearchMetricsSink["observe"]>[0]): void {
    this.parses.inc({ mode: entry.mode, reason: entry.reason ?? "" });
    this.latency.observe({ mode: entry.mode }, entry.latencyMs / 1000);
  }
}

/** Trợ giúp ban tổ chức (AI-15): tỷ lệ phải dùng bản mẫu theo lý do. Nhãn là mã hữu hạn. */
export class OrganizerAiMetrics implements OrganizerAiMetricsSink {
  private readonly outputs: Counter<"feature" | "mode" | "reason">;

  constructor(registry: Registry) {
    this.outputs = new Counter({
      name: "ai_organizer_outputs_total",
      help: "Organizer AI outputs (description draft, sales summary) by mode and fallback reason",
      labelNames: ["feature", "mode", "reason"],
      registers: [registry],
    });
  }

  observe(entry: Parameters<OrganizerAiMetricsSink["observe"]>[0]): void {
    this.outputs.inc({ feature: entry.feature, mode: entry.mode, reason: entry.reason ?? "" });
  }
}

@Injectable()
export class MetricsService {
  readonly registry = new Registry();
  readonly http: HttpMetrics;
  readonly ai: AiMetrics;
  /** Kết quả xử lý message ingest (AI-02); trùng lặp được Inbox chặn trước handler nên không đếm ở đây. */
  readonly ingest: Counter<"consumer" | "result">;
  /** Số lượt truy xuất kho tri thức theo chế độ (AI-05); `lexical` tăng nghĩa là Embedder đang lỗi. */
  readonly kbSearch: Counter<"mode">;
  readonly chat: ChatMetrics;
  readonly search: SearchMetrics;
  readonly organizerAi: OrganizerAiMetrics;
  /** Lượt API gợi ý trả ≥ 1 mục, theo bề mặt (AI-12): mẫu số của CTR xấp xỉ. */
  readonly recoServed: Counter<"surface">;
  /** Lượt xem/click từ FE (AI-12): `recorded` hoặc `ignored` (trùng trong 30 phút / item ẩn). */
  readonly interactions: Counter<"kind" | "item_type" | "result">;

  constructor() {
    collectDefaultMetrics({ register: this.registry });
    this.http = new HttpMetrics(this.registry, SERVICE_NAME);
    this.ai = new AiMetrics(this.registry);
    this.chat = new ChatMetrics(this.registry);
    this.search = new SearchMetrics(this.registry);
    this.organizerAi = new OrganizerAiMetrics(this.registry);
    this.ingest = new Counter({
      name: "ai_ingest_messages_total",
      help: "Kafka messages applied by the AI ingest consumers, by handler result",
      labelNames: ["consumer", "result"],
      registers: [this.registry],
    });
    this.recoServed = new Counter({
      name: "ai_recommendations_served_total",
      help: "Recommendation responses with at least one item, by surface",
      labelNames: ["surface"],
      registers: [this.registry],
    });
    this.interactions = new Counter({
      name: "ai_interactions_total",
      help: "View/click signals from the web app, by kind, item type and result",
      labelNames: ["kind", "item_type", "result"],
      registers: [this.registry],
    });
    this.kbSearch = new Counter({
      name: "ai_kb_search_total",
      help: "Knowledge base retrievals by mode (hybrid = tsvector + vector RRF, lexical = fallback)",
      labelNames: ["mode"],
      registers: [this.registry],
    });
  }
}

@Injectable()
export class MetricsMiddleware implements NestMiddleware {
  constructor(private readonly metrics: MetricsService) {}

  use(req: Request, res: Response, next: NextFunction): void {
    this.metrics.http.observe(req, res, next);
  }
}

/** Chỉ để Prometheus scrape trong mạng nội bộ; KHÔNG route qua Kong. */
@ApiExcludeController()
@Public()
@Controller("metrics")
export class MetricsController {
  constructor(private readonly metrics: MetricsService) {}

  @Get()
  async scrape(@Res({ passthrough: true }) res: Response): Promise<string> {
    res.setHeader("Content-Type", this.metrics.registry.contentType);
    return this.metrics.registry.metrics();
  }
}
