import { Inject, Injectable, OnApplicationShutdown, OnModuleInit } from "@nestjs/common";
import { PrismaClient } from "../../generated/client";
import { ENV } from "../app.tokens";
import type { Env } from "../config/env.schema";

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnApplicationShutdown {
  constructor(@Inject(ENV) env: Pick<Env, "DATABASE_URL">) {
    super({ datasources: { db: { url: env.DATABASE_URL } } });
  }

  // Kết nối lần đầu mất vài giây, lâu hơn thời gian booking chờ báo giá (800 ms).
  // DB chưa lên thì vẫn khởi động: /health/ready báo lỗi và Prisma tự kết nối lại khi có truy vấn.
  async onModuleInit(): Promise<void> {
    await this.$connect().catch(() => undefined);
  }

  async onApplicationShutdown(): Promise<void> {
    await this.$disconnect();
  }
}
