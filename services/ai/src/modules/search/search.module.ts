import { Module } from "@nestjs/common";
import type { Logger } from "@ticketing/common";
import type { Pool } from "pg";
import { ENV, LLM_CLIENT, LOGGER, PG_POOL } from "../../app.tokens";
import type { Env } from "../../config/env.schema";
import { DbModule } from "../../db/db-health.service";
import { MetricsService } from "../../metrics/metrics";
import { AiCoreModule } from "../ai-core/ai-core.module";
import { loadPrompt } from "../chat/chat-prompt";
import { HttpCatalogClient } from "../ingest/catalog-client";
import type { LlmClient } from "../llm/llm.types";
import { RecommendReader } from "../recommend/recommend.repository";
import { SearchController } from "./search.controller";
import { type SearchCategorySource, SearchService } from "./search.service";

export const SEARCH_PROMPT = { name: "search-parse", version: "v1" } as const;

/** Thể loại đọc từ ai_db qua RecommendReader có sẵn (AI-03), không thêm câu SQL mới. */
export function categorySource(pool: Pool): SearchCategorySource {
  const reader = new RecommendReader(pool);
  return {
    categories: () => reader.categories(),
    eventCategories: async () =>
      new Map((await reader.visibleItems("EVENT")).map((e) => [e.ref_id, e.category_slug])),
  };
}

/** Tìm kiếm ngôn ngữ tự nhiên (AI-13): POST /v1/search/parse. */
@Module({
  imports: [DbModule, AiCoreModule],
  controllers: [SearchController],
  providers: [
    {
      provide: SearchService,
      inject: [ENV, LOGGER, PG_POOL, LLM_CLIENT, MetricsService],
      useFactory: (env: Env, logger: Logger, pool: Pool, llm: LlmClient, metrics: MetricsService) =>
        new SearchService(
          llm,
          new HttpCatalogClient(env.CATALOG_BASE_URL, env.CATALOG_TIMEOUT_MS),
          categorySource(pool),
          {
            // Đọc file prompt một lần lúc khởi động: thiếu file thì service không lên (fail-fast).
            prompt: loadPrompt(SEARCH_PROMPT.name, SEARCH_PROMPT.version),
            logger,
            metrics: metrics.search,
            onMasked: (counts) => metrics.ai.countMasked(counts),
          },
        ),
    },
  ],
  exports: [SearchService],
})
export class SearchModule {}
