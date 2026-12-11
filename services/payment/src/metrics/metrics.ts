import { Controller, Get, Injectable, NestMiddleware, Res } from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import { HttpMetrics } from "@ticketing/common";
import { SERVICE_NAME } from "../service.constants";
import { Public } from "@ticketing/auth-guard";
import type { NextFunction, Request, Response } from "express";
import { Counter, Gauge, Registry, collectDefaultMetrics } from "prom-client";

@Injectable()
export class MetricsService {
  readonly registry = new Registry();
  readonly paymentResults: Counter<"provider" | "code">;
  readonly refunds: Counter<"status">;
  readonly reconRuns: Counter<"trigger" | "result">;
  readonly reconPayments: Counter<"outcome">;
  readonly reconLastRun: Gauge<"trigger">;
  readonly reconLastDuration: Gauge<"trigger">;
  readonly http: HttpMetrics;

  constructor() {
    collectDefaultMetrics({ register: this.registry });
    this.refunds = new Counter({
      name: "refunds_total",
      help: "Durably recorded refund attempt outcomes",
      labelNames: ["status"],
      registers: [this.registry],
    });
    this.paymentResults = new Counter({
      name: "payment_callback_total",
      help: "Payment callback outcomes",
      labelNames: ["provider", "code"],
      registers: [this.registry],
    });
    this.reconRuns = new Counter({
      name: "payment_reconciliation_runs_total",
      help: "Gateway reconciliation runs by trigger and result",
      labelNames: ["trigger", "result"],
      registers: [this.registry],
    });
    this.reconPayments = new Counter({
      name: "payment_reconciliation_payments_total",
      help: "Payments handled by reconciliation (matched, mismatched, applied, error)",
      labelNames: ["outcome"],
      registers: [this.registry],
    });
    this.reconLastRun = new Gauge({
      name: "payment_reconciliation_last_run_timestamp_seconds",
      help: "Unix time the last reconciliation run finished",
      labelNames: ["trigger"],
      registers: [this.registry],
    });
    this.reconLastDuration = new Gauge({
      name: "payment_reconciliation_last_run_duration_seconds",
      help: "Duration of the last reconciliation run",
      labelNames: ["trigger"],
      registers: [this.registry],
    });
    this.http = new HttpMetrics(this.registry, SERVICE_NAME);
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
