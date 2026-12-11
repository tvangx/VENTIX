import {
  Inject,
  Injectable,
  Module,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from "@nestjs/common";
import type { Logger } from "@ticketing/common";
import type { Pool } from "pg";
import { EMBEDDER, ENV, LOGGER, PG_POOL } from "../../app.tokens";
import type { Env } from "../../config/env.schema";
import { DbModule } from "../../db/db-health.service";
import { AiCoreModule } from "../ai-core/ai-core.module";
import { AiSwitch } from "../ai-core/ai-switch";
import type { Embedder } from "../embedding/embedder";
import { PersonalRecommendController, RecommendController } from "./recommend.controller";
import { RecommenderJob } from "./recommend.job";
import { PgRecoStore } from "./recommend.repository";
import { RecommendService } from "./recommend.service";

/** Lượt đầu chạy sau khi khởi động một chút, để không tranh tài nguyên lúc service mới lên. */
const FIRST_RUN_DELAY_MS = 15_000;

/** Hẹn giờ job tính sẵn; `RECO_REFRESH_INTERVAL_S=0` thì tắt. Lỗi một lượt chỉ ghi log. */
@Injectable()
export class RecommenderScheduler implements OnApplicationBootstrap, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<unknown> | null = null;

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(LOGGER) private readonly logger: Logger,
    private readonly job: RecommenderJob,
  ) {}

  onApplicationBootstrap(): void {
    const intervalMs = this.env.RECO_REFRESH_INTERVAL_S * 1000;
    if (intervalMs <= 0) return;
    const tick = (): void => {
      this.running = this.job.run().catch((error: unknown) => {
        const reason = error instanceof Error ? error.name : "unknown";
        this.logger.error({ job: "reco-rebuild", reason }, "recommendation rebuild failed");
      });
      this.timer = setTimeout(tick, intervalMs);
      this.timer.unref();
    };
    this.timer = setTimeout(tick, Math.min(FIRST_RUN_DELAY_MS, intervalMs));
    this.timer.unref();
  }

  /** Chờ lượt đang chạy xong trước khi pool `pg` đóng (module này import DbModule nên hủy trước). */
  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await this.running;
  }
}

@Module({
  imports: [DbModule, AiCoreModule],
  controllers: [RecommendController, PersonalRecommendController],
  providers: [
    RecommendService,
    {
      provide: RecommenderJob,
      inject: [ENV, LOGGER, PG_POOL, EMBEDDER, AiSwitch],
      useFactory: (env: Env, logger: Logger, pool: Pool, embedder: Embedder, aiSwitch: AiSwitch) =>
        new RecommenderJob(new PgRecoStore(pool), embedder, logger, {
          embeddingEnabled: () => aiSwitch.isEnabled,
          maxInputChars: env.EMBED_MAX_INPUT_CHARS,
          batchSize: env.EMBED_MAX_BATCH,
          pauseMs: env.RECO_EMBED_PAUSE_MS,
        }),
    },
    RecommenderScheduler,
  ],
  exports: [RecommenderJob],
})
export class RecommendModule {}
