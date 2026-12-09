import { Inject, Injectable, NestMiddleware } from "@nestjs/common";
import { ProblemException } from "@ticketing/common";
import type { NextFunction, Request, Response } from "express";
import { ENV } from "../../app.tokens";
import type { Env } from "../../config/env.schema";

/**
 * Công tắc AI_ENABLED (ADR-0026 quyết định 9). Đọc từ env lúc khởi động; đổi bằng cách đặt lại
 * biến và khởi động lại container (demo ở AI-08). Giữ trong service để test bật/tắt được.
 */
@Injectable()
export class AiSwitch {
  private enabled: boolean;
  readonly retryAfterSeconds: number;

  constructor(@Inject(ENV) env: Env) {
    this.enabled = env.AI_ENABLED;
    this.retryAfterSeconds = env.AI_RETRY_AFTER_S;
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  set(enabled: boolean): void {
    this.enabled = enabled;
  }
}

/**
 * Khi AI tắt: mọi route /v1/* trả 503 AI_DEGRADED kèm Retry-After, TRƯỚC khi chạm auth hay DB,
 * để FE ẩn widget nhanh. /health/* và /metrics không bị ảnh hưởng (Kong/Prometheus vẫn thấy service sống).
 */
@Injectable()
export class AiEnabledMiddleware implements NestMiddleware {
  constructor(private readonly aiSwitch: AiSwitch) {}

  use(req: Request, res: Response, next: NextFunction): void {
    const path = req.originalUrl.split("?")[0] ?? "";
    if (this.aiSwitch.isEnabled || !path.startsWith("/v1/")) {
      next();
      return;
    }
    res.setHeader("Retry-After", String(this.aiSwitch.retryAfterSeconds));
    next(
      new ProblemException("AI_DEGRADED", 503, "AI features are temporarily disabled", {
        reason: "AI_DISABLED",
      }),
    );
  }
}
