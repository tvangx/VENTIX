import { Module } from "@nestjs/common";
import type { Logger } from "@ticketing/common";
import type { Pool } from "pg";
import { EMBEDDER, ENV, LOGGER, PG_POOL } from "../../app.tokens";
import type { Env } from "../../config/env.schema";
import { DbModule } from "../../db/db-health.service";
import { MetricsService } from "../../metrics/metrics";
import { AiCoreModule } from "../ai-core/ai-core.module";
import { AiSwitch } from "../ai-core/ai-switch";
import type { Embedder } from "../embedding/embedder";
import { KbAdminController } from "./kb-admin.controller";
import { KbIndexer } from "./kb-indexer";
import { KbRetriever } from "./kb-retriever";
import { KbRepository } from "./kb.repository";
import { KbService } from "./kb.service";

/** Kho tri thức + truy xuất lai (AI-05). KbRetriever được export cho chat RAG (AI-06). */
@Module({
  imports: [DbModule, AiCoreModule],
  controllers: [KbAdminController],
  providers: [
    {
      provide: KbRepository,
      inject: [PG_POOL],
      useFactory: (pool: Pool) => new KbRepository(pool),
    },
    {
      provide: KbIndexer,
      inject: [ENV, LOGGER, KbRepository, EMBEDDER, AiSwitch],
      useFactory: (
        env: Env,
        logger: Logger,
        repo: KbRepository,
        embedder: Embedder,
        aiSwitch: AiSwitch,
      ) =>
        new KbIndexer(repo, embedder, logger, {
          batchSize: env.EMBED_MAX_BATCH,
          pauseMs: env.KB_EMBED_PAUSE_MS,
          embeddingEnabled: () => aiSwitch.isEnabled,
        }),
    },
    {
      provide: KbRetriever,
      inject: [LOGGER, KbRepository, EMBEDDER, AiSwitch, MetricsService],
      useFactory: (
        logger: Logger,
        repo: KbRepository,
        embedder: Embedder,
        aiSwitch: AiSwitch,
        metrics: MetricsService,
      ) =>
        new KbRetriever(repo, embedder, logger, {
          embeddingEnabled: () => aiSwitch.isEnabled,
          onSearch: (mode) => metrics.kbSearch.inc({ mode }),
        }),
    },
    {
      provide: KbService,
      inject: [KbRepository, KbIndexer],
      useFactory: (repo: KbRepository, indexer: KbIndexer) => new KbService(repo, indexer),
    },
  ],
  exports: [KbRetriever, KbService],
})
export class KbModule {}
