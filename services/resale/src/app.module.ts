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
import { ListingController } from "./modules/listings/listing.controller";
import { ListingService } from "./modules/listings/listing.service";
import { ListingRepository } from "./modules/listings/listing.repository";
import { TicketSource } from "./modules/listings/ticket-source";
import { ListingOperationRepository } from "./modules/listings/listing-operation.repository";
import { ListingOperationsService } from "./modules/listings/listing-operations.service";
import { TicketFreezes } from "./modules/listings/ticket-freezes";
import { ResaleOrderController } from "./modules/orders/resale-order.controller";
import { ResaleOrderService } from "./modules/orders/resale-order.service";
import { RefundRequester } from "./modules/orders/refund-requester";
import { ResaleOrderRepository } from "./modules/orders/resale-order.repository";
import { AdminEscrowController, EscrowController } from "./modules/escrow/escrow.controller";
import { EscrowRepository } from "./modules/escrow/escrow.repository";
import { EscrowService } from "./modules/escrow/escrow.service";
import { OrderHandler } from "./messaging/order.handler";
import { ListingHandler } from "./messaging/listing.handler";
import { ResaleWorker } from "./messaging/resale-worker";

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
        ListingController,
        ResaleOrderController,
        EscrowController,
        AdminEscrowController,
      ],
      providers: [
        { provide: ENV, useValue: env },
        { provide: LOGGER, useValue: logger },
        MetricsService,
        ListingRepository,
        ListingService,
        TicketSource,
        ListingOperationRepository,
        ListingOperationsService,
        TicketFreezes,
        ResaleOrderRepository,
        RefundRequester,
        EscrowRepository,
        EscrowService,
        ResaleOrderService,
        ListingHandler,
        OrderHandler,
        ResaleWorker,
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
