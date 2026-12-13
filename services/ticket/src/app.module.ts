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
import { TicketRepository } from "./modules/tickets/ticket.repository";
import { TicketSecrets } from "./modules/tickets/ticket-secrets";
import { TicketHandler } from "./messaging/ticket.handler";
import { TicketWorker } from "./messaging/ticket-worker";
import { TicketService } from "./modules/tickets/ticket.service";
import { TicketController } from "./modules/tickets/ticket.controller";
import { GateController } from "./modules/gates/gate.controller";
import { GateService } from "./modules/gates/gate.service";
import { GateRepository } from "./modules/gates/gate.repository";
import { TicketIdempotency } from "./modules/tickets/ticket-idempotency";
import { CheckinController } from "./modules/checkin/checkin.controller";
import { CheckinService } from "./modules/checkin/checkin.service";
import { CheckinRepository } from "./modules/checkin/checkin.repository";
import { OfflineController } from "./modules/offline/offline.controller";
import { OfflineService } from "./modules/offline/offline.service";
import { OfflineRepository } from "./modules/offline/offline.repository";
import { OfflineKeys } from "./modules/offline/offline-keys";
import { FreezeController } from "./modules/freezes/freeze.controller";
import { OrderResaleController } from "./modules/freezes/order-resale.controller";
import { FreezeService } from "./modules/freezes/freeze.service";
import { FreezeRepository } from "./modules/freezes/freeze.repository";
import { NftWorker } from "./modules/nft/nft-worker";
import { NftHandler } from "./modules/nft/nft.handler";
import { NftRepository } from "./modules/nft/nft.repository";
import { NftTxRepository } from "./modules/nft/nft-tx.repository";
import { VerifyController } from "./modules/verify/verify.controller";
import { VerifyGuard } from "./modules/verify/verify.guard";
import { VerifyRepository } from "./modules/verify/verify.repository";
import { VerifyService } from "./modules/verify/verify.service";
import { StatsController } from "./modules/stats/stats.controller";
import { StatsService } from "./modules/stats/stats.service";
import { StatsRepository } from "./modules/stats/stats.repository";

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
        TicketController,
        GateController,
        CheckinController,
        OfflineController,
        FreezeController,
        OrderResaleController,
        VerifyController,
        StatsController,
      ],
      providers: [
        { provide: ENV, useValue: env },
        { provide: LOGGER, useValue: logger },
        MetricsService,
        TicketRepository,
        TicketService,
        StatsService,
        StatsRepository,
        GateService,
        GateRepository,
        TicketIdempotency,
        CheckinService,
        CheckinRepository,
        OfflineService,
        OfflineRepository,
        OfflineKeys,
        FreezeService,
        FreezeRepository,
        {
          provide: TicketSecrets,
          inject: [ENV],
          useFactory: (config: Env) =>
            new TicketSecrets(
              config.TICKET_ENCRYPTION_KEYS ?? {},
              config.TICKET_ACTIVE_KEY_ID ?? "",
            ),
        },
        TicketHandler,
        TicketWorker,
        NftHandler,
        NftRepository,
        NftTxRepository,
        NftWorker,
        VerifyService,
        VerifyRepository,
        VerifyGuard,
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
