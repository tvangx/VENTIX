import { PaymentController } from "./modules/payments/payment.controller";
import { PaymentRepository } from "./modules/payments/payment.repository";
import { PaymentService } from "./modules/payments/payment.service";
import { PaymentWorker } from "./messaging/payment-worker";
import { DynamicModule, MiddlewareConsumer, Module, NestModule } from "@nestjs/common";
import { AuthModule } from "@ticketing/auth-guard";
import { Logger, RequestIdMiddleware } from "@ticketing/common";
import { ENV, LOGGER } from "./app.tokens";
import { HttpLoggingMiddleware } from "./common/http-logging.middleware";
import type { Env } from "./config/env.schema";
import { DbModule } from "./db/db-health.service";
import { HealthController } from "./health/health.controller";
import { MetricsController, MetricsService } from "./metrics/metrics";
import { WhoamiController } from "./modules/whoami/whoami.controller";
import { RefundController } from "./modules/refunds/refund.controller";
import { ResaleRefundGuard } from "./modules/refunds/resale-guard";
import { RefundService } from "./modules/refunds/refund.service";
import { RefundRepository } from "./modules/refunds/refund.repository";
import { RefundWorker } from "./modules/refunds/refund-worker";
import { ReconciliationController } from "./modules/reconciliation/reconciliation.controller";
import { ReconciliationService } from "./modules/reconciliation/reconciliation.service";
import { ReconciliationWorker } from "./modules/reconciliation/reconciliation-worker";
import { MockGatewayCore } from "./modules/mock-gateway/mock-gateway.core";
import { MockGatewayService } from "./modules/mock-gateway/mock-gateway.service";
import { MockGatewayWorker } from "./modules/mock-gateway/mock-gateway.worker";
import { MockGatewayController } from "./modules/mock-gateway/mock-gateway.controller";
import { DemoController, GatewayInfoController } from "./modules/mock-gateway/demo.controller";

@Module({})
export class AppModule implements NestModule {
  static register(env: Env, logger: Logger): DynamicModule {
    return {
      module: AppModule,
      imports: [
        DbModule,
        AuthModule.register({
          issuer: env.AUTH_ISSUER,
          audience: env.AUTH_AUDIENCE,
          jwksUri: env.AUTH_JWKS_URI,
          publicKeyPem: env.AUTH_PUBLIC_KEY_PEM,
        }),
      ],
      controllers: [
        HealthController,
        MetricsController,
        WhoamiController,
        PaymentController,
        RefundController,
        ReconciliationController,
        MockGatewayController,
        GatewayInfoController,
        DemoController,
      ],
      providers: [
        { provide: ENV, useValue: env },
        { provide: LOGGER, useValue: logger },
        MetricsService,
        PaymentRepository,
        PaymentService,
        PaymentWorker,
        RefundService,
        ResaleRefundGuard,
        RefundRepository,
        RefundWorker,
        ReconciliationService,
        ReconciliationWorker,
        MockGatewayCore,
        MockGatewayService,
        MockGatewayWorker,
      ],
      // global + exports: để các module con (DbModule, …) inject được ENV/LOGGER.
      exports: [ENV, LOGGER],
      global: true,
    };
  }

  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestIdMiddleware, HttpLoggingMiddleware).forRoutes("*");
  }
}
