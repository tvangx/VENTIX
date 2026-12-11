import { DynamicModule, MiddlewareConsumer, Module, NestModule } from "@nestjs/common";
import { AuthModule } from "@ticketing/auth-guard";
import { Logger, RequestIdMiddleware } from "@ticketing/common";
import { ENV, LOGGER } from "./app.tokens";
import { HttpLoggingMiddleware } from "./common/http-logging.middleware";
import type { Env } from "./config/env.schema";
import { DbModule } from "./db/db-health.service";
import { HealthController } from "./health/health.controller";
import { MetricsController, MetricsService } from "./metrics/metrics";
import { AiCoreModule } from "./modules/ai-core/ai-core.module";
import { AiEnabledMiddleware } from "./modules/ai-core/ai-switch";
import { ChatModule } from "./modules/chat/chat.module";
import { IngestModule } from "./modules/ingest/ingest.service";
import { InteractionsModule } from "./modules/interactions/interactions.module";
import { KbModule } from "./modules/kb/kb.module";
import { OrganizerAiModule } from "./modules/organizer/organizer-ai.module";
import { RecommendModule } from "./modules/recommend/recommend.module";
import { SearchModule } from "./modules/search/search.module";
import { StatusController } from "./modules/status/status.controller";

@Module({})
export class AppModule implements NestModule {
  static register(env: Env, logger: Logger): DynamicModule {
    return {
      module: AppModule,
      imports: [
        DbModule,
        AiCoreModule,
        IngestModule,
        RecommendModule,
        KbModule,
        ChatModule,
        InteractionsModule,
        SearchModule,
        OrganizerAiModule,
        AuthModule.register({
          issuer: env.AUTH_ISSUER,
          audience: env.AUTH_AUDIENCE,
          jwksUri: env.AUTH_JWKS_URI,
          publicKeyPem: env.AUTH_PUBLIC_KEY_PEM,
        }),
      ],
      controllers: [HealthController, MetricsController, StatusController],
      providers: [
        { provide: ENV, useValue: env },
        { provide: LOGGER, useValue: logger },
        MetricsService,
      ],
      // global + exports: để các module con (DbModule, AiCoreModule…) inject được ENV/LOGGER/metrics.
      // AuthModule re-export để ChatController kiểm JWT tùy chọn bằng JwtVerifier (AI-06).
      exports: [ENV, LOGGER, MetricsService, AuthModule],
      global: true,
    };
  }

  configure(consumer: MiddlewareConsumer): void {
    // AiEnabledMiddleware sau RequestId để lỗi 503 vẫn mang request_id.
    consumer.apply(RequestIdMiddleware, HttpLoggingMiddleware, AiEnabledMiddleware).forRoutes("*");
  }
}
