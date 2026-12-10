import { Controller, Get, Injectable, NestMiddleware, Res } from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import { HttpMetrics } from "@ticketing/common";
import { SERVICE_NAME } from "../service.constants";
import { Public } from "@ticketing/auth-guard";
import type { NextFunction, Request, Response } from "express";
import { Counter, Histogram, Registry, collectDefaultMetrics } from "prom-client";
import type { PiiKind } from "../modules/guardrail/pii";
import type { ExecutionMetricsSink } from "../modules/llm/resilient-executor";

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

@Injectable()
export class MetricsService {
  readonly registry = new Registry();
  readonly http: HttpMetrics;
  readonly ai: AiMetrics;
  /** Kết quả xử lý message ingest (AI-02); trùng lặp được Inbox chặn trước handler nên không đếm ở đây. */
  readonly ingest: Counter<"consumer" | "result">;
  /** Số lượt truy xuất kho tri thức theo chế độ (AI-05); `lexical` tăng nghĩa là Embedder đang lỗi. */
  readonly kbSearch: Counter<"mode">;

  constructor() {
    collectDefaultMetrics({ register: this.registry });
    this.http = new HttpMetrics(this.registry, SERVICE_NAME);
    this.ai = new AiMetrics(this.registry);
    this.ingest = new Counter({
      name: "ai_ingest_messages_total",
      help: "Kafka messages applied by the AI ingest consumers, by handler result",
      labelNames: ["consumer", "result"],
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
