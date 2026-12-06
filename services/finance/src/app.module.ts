import { DynamicModule, MiddlewareConsumer, Module, NestModule } from "@nestjs/common";
import { AuthModule } from "@ticketing/auth-guard";
import { Logger, RequestIdMiddleware } from "@ticketing/common";
import { ENV, LOGGER } from "./app.tokens";
import { HttpLoggingMiddleware } from "./common/http-logging.middleware";
import type { Env } from "./config/env.schema";
import { DbModule } from "./db/db-health.service";
import { HealthController } from "./health/health.controller";
import { MetricsController, MetricsMiddleware, MetricsService } from "./metrics/metrics";
import { WhoamiController } from "./modules/whoami/whoami.controller";
import { FinanceController } from "./modules/finance.controller";
import { ResalePayoutsController } from "./modules/resale-payouts/resale-payouts.controller";
import { ResalePayoutsService } from "./modules/resale-payouts/resale-payouts.service";
import { PayoutTreasuryController } from "./modules/payout-treasury.controller";
import { FinanceRepository } from "./modules/finance.repository";
import { StatsService } from "./modules/stats/stats.service";
import { AuditService } from "./modules/audit/audit.service";
import { DlqService } from "./modules/dlq/dlq.service";
import { BankAccountCrypto } from "./modules/crypto/bank-account.crypto";
import { FinanceIdempotencyService } from "./modules/idempotency/idempotency.service";
import { BankAccountsService } from "./modules/bank-accounts/bank-accounts.service";
import { TreasuryService } from "./modules/treasury/treasury.service";
import { PayoutsService } from "./modules/payouts/payouts.service";
import { FinanceHandler } from "./messaging/finance.handler";
import { SeatPrefetch } from "./messaging/seat-prefetch";
import { FinanceWorker } from "./messaging/finance-worker";
import { InvoiceRepository } from "./modules/invoices/invoice.repository";
import { InvoiceWorker } from "./modules/invoices/invoice-worker";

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
        FinanceController,
        PayoutTreasuryController,
        ResalePayoutsController,
      ],
      providers: [
        { provide: ENV, useValue: env },
        { provide: LOGGER, useValue: logger },
        MetricsService,
        FinanceRepository,
        BankAccountCrypto,
        FinanceIdempotencyService,
        BankAccountsService,
        TreasuryService,
        PayoutsService,
        ResalePayoutsService,
        StatsService,
        AuditService,
        DlqService,
        FinanceHandler,
        SeatPrefetch,
        FinanceWorker,
        InvoiceRepository,
        InvoiceWorker,
      ],
      // global + exports: để các module con (DbModule, …) inject được ENV/LOGGER.
      exports: [ENV, LOGGER],
      global: true,
    };
  }

  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestIdMiddleware, HttpLoggingMiddleware, MetricsMiddleware).forRoutes("*");
  }
}
