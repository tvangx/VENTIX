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
import { PrismaService } from "./db/prisma.service";
import { AuthKeys } from "./modules/auth/auth-keys";
import { AuthController, JwksController } from "./modules/auth/auth.controller";
import { AuthRepository } from "./modules/auth/auth.repository";
import { AuthService } from "./modules/auth/auth.service";
import { IdempotencyService } from "./modules/auth/idempotency.service";
import { GoogleController } from "./modules/auth/google.controller";
import { GoogleProvider } from "./modules/auth/google.provider";
import { GoogleRepository } from "./modules/auth/google.repository";
import { GoogleService } from "./modules/auth/google.service";
import { AccessController, TenantContextController } from "./modules/access/access.controller";
import { AccessRepository } from "./modules/access/access.repository";
import { AccessService } from "./modules/access/access.service";
import { TenantGuard } from "./modules/access/tenant.guard";
import {
  AdminOrganizersController,
  OrganizersController,
} from "./modules/organizers/organizers.controller";
import { OrganizersRepository } from "./modules/organizers/organizers.repository";
import { OrganizersService } from "./modules/organizers/organizers.service";
import { DocumentsStorage } from "./modules/organizers/documents.storage";
import { AdminUsersController } from "./modules/admin-users/admin-users.controller";
import { AdminUsersRepository } from "./modules/admin-users/admin-users.repository";
import { AdminUsersService } from "./modules/admin-users/admin-users.service";
import { StaffController } from "./modules/staff/staff.controller";
import { StaffService } from "./modules/staff/staff.service";
import { EmailVerificationController } from "./modules/email-verification/email-verification.controller";
import { EmailVerificationMailer } from "./modules/email-verification/email-verification.mailer";
import { EmailVerificationService } from "./modules/email-verification/email-verification.service";
import { KycController, InternalKycController } from "./modules/kyc/kyc.controller";
import { KycService } from "./modules/kyc/kyc.service";
import { KycRepository } from "./modules/kyc/kyc.repository";
import { KycRuntime } from "./modules/kyc/kyc-runtime";
import { KycMailer } from "./modules/kyc/kyc-mailer";
import { KycCrypto } from "./modules/kyc/kyc-crypto";
import { IdentityOutbox } from "./modules/kyc/identity-outbox";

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
        AuthController,
        JwksController,
        GoogleController,
        EmailVerificationController,
        AccessController,
        TenantContextController,
        OrganizersController,
        AdminOrganizersController,
        AdminUsersController,
        StaffController,
        KycController,
        InternalKycController,
      ],
      providers: [
        { provide: ENV, useValue: env },
        { provide: LOGGER, useValue: logger },
        MetricsService,
        PrismaService,
        AuthKeys,
        AuthRepository,
        AuthService,
        IdempotencyService,
        EmailVerificationService,
        EmailVerificationMailer,
        GoogleProvider,
        GoogleRepository,
        GoogleService,
        AccessRepository,
        AccessService,
        TenantGuard,
        OrganizersRepository,
        OrganizersService,
        DocumentsStorage,
        AdminUsersRepository,
        AdminUsersService,
        StaffService,
        KycService,
        KycRepository,
        KycRuntime,
        KycMailer,
        IdentityOutbox,
        {
          provide: KycCrypto,
          inject: [ENV],
          useFactory: (config: Env) =>
            new KycCrypto(
              config.KYC_ENCRYPTION_KEYS ?? {},
              config.KYC_ACTIVE_KEY_ID ?? "",
              config.KYC_HMAC_PEPPER ?? "",
            ),
        },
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
