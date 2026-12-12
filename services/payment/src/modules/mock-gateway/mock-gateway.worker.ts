import {
  BeforeApplicationShutdown,
  Inject,
  Injectable,
  OnApplicationBootstrap,
} from "@nestjs/common";
import { Logger } from "@ticketing/common";
import { ENV, LOGGER } from "../../app.tokens";
import { Env } from "../../config/env.schema";
import { MockGatewayService } from "./mock-gateway.service";

/** Gửi IPN trễ/retry của cổng giả. Chạy cùng các worker khác (PAYMENT_WORKERS_ENABLED) và chỉ khi cổng giả bật. */
@Injectable()
export class MockGatewayWorker implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private timer?: NodeJS.Timeout;
  private pending?: Promise<void>;
  constructor(
    private readonly gateway: MockGatewayService,
    @Inject(ENV) private readonly env: Env,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}
  onApplicationBootstrap(): void {
    if (!this.env.PAYMENT_WORKERS_ENABLED || !this.gateway.enabled) return;
    this.timer = setInterval(() => {
      if (this.pending) return;
      this.pending = this.gateway
        .tick()
        .then(() => undefined)
        .catch(() =>
          this.logger.error(
            { request_id: "mock-gateway", trace_id: "mock-gateway" },
            "mock gateway: IPN delivery tick failed; will retry",
          ),
        )
        .finally(() => {
          this.pending = undefined;
        });
    }, 1000);
    this.timer.unref();
  }
  async beforeApplicationShutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.pending;
  }
}
