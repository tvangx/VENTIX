import {
  BeforeApplicationShutdown,
  Inject,
  Injectable,
  OnApplicationBootstrap,
} from "@nestjs/common";
import { Logger } from "@ticketing/common";
import { ENV, LOGGER } from "../../app.tokens";
import { Env } from "../../config/env.schema";
import { ReconciliationService } from "./reconciliation.service";

/** Lịch định kỳ; mọi instance đều đặt lịch, khóa advisory chọn leader cho từng lần chạy. */
@Injectable()
export class ReconciliationWorker implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private timer?: NodeJS.Timeout;
  private running: Promise<void> = Promise.resolve();
  private stopping = false;
  constructor(
    private readonly service: ReconciliationService,
    @Inject(ENV) private readonly env: Env,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}
  onApplicationBootstrap(): void {
    if (this.env.PAYMENT_WORKERS_ENABLED && this.env.PAYMENT_RECONCILIATION_ENABLED)
      this.schedule(Math.min(10_000, this.env.PAYMENT_RECONCILIATION_INTERVAL_SEC * 1000));
  }
  private schedule(delayMs: number): void {
    this.timer = setTimeout(() => {
      this.running = this.service
        .runOnce("SCHEDULED", "payment-reconciliation")
        .then(() => undefined)
        .catch(() => {
          this.logger.error(
            { request_id: "payment-reconciliation", trace_id: "payment-reconciliation" },
            "payment reconciliation tick failed; will retry next interval",
          );
        })
        .finally(() => {
          // ±10% jitter để các instance không đồng bộ nhịp.
          if (!this.stopping)
            this.schedule(
              this.env.PAYMENT_RECONCILIATION_INTERVAL_SEC * 1000 * (0.9 + Math.random() * 0.2),
            );
        });
    }, delayMs);
    this.timer.unref();
  }
  async beforeApplicationShutdown(): Promise<void> {
    this.stopping = true;
    clearTimeout(this.timer);
    await this.running;
  }
}
