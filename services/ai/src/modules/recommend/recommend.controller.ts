import { Controller, Get, Inject, Param, Query } from "@nestjs/common";
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from "@nestjs/swagger";
import { Public } from "@ticketing/auth-guard";
import { Type } from "class-transformer";
import { IsIn, IsInt, IsOptional, IsUUID, Matches, Max, Min } from "class-validator";
import { RecommendService } from "./recommend.service";

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

class LimitQuery {
  @ApiPropertyOptional({ minimum: 1, maximum: 50, default: 10 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  k?: number;
}

class EventQuery extends LimitQuery {
  @ApiProperty({ format: "uuid", description: "Event id (event-service)" })
  @IsUUID()
  event_id!: string;
}

class TrendingQuery extends LimitQuery {
  @ApiPropertyOptional({ example: "pop", description: "Category slug filter" })
  @IsOptional()
  @Matches(SLUG)
  category?: string;
}

export const CATEGORY_SCOPES = ["recommendable", "all"] as const;
export type CategoryScope = (typeof CATEGORY_SCOPES)[number];

class CategoryEventsQuery extends LimitQuery {
  @ApiPropertyOptional({
    enum: CATEGORY_SCOPES,
    default: "recommendable",
    description:
      "recommendable = only events still recommendable (not started, sale not closed); " +
      "all = every visible (not cancelled/hidden) event of the category, e.g. to filter a catalog list",
  })
  @IsOptional()
  @IsIn(CATEGORY_SCOPES)
  scope?: CategoryScope;
}

class SlugParam {
  @ApiProperty({ example: "pop" })
  @Matches(SLUG)
  slug!: string;
}

class RecommendationItem {
  @ApiProperty({ format: "uuid", description: "Event id or merch product id" })
  ref_id!: string;
  @ApiProperty({ enum: ["EVENT", "MERCH"] })
  item_type!: string;
  @ApiProperty()
  title!: string;
  @ApiProperty({ type: String, format: "date-time", nullable: true })
  starts_at!: string | null;
  @ApiProperty({ type: String, nullable: true })
  category_slug!: string | null;
  @ApiProperty({ description: "Ranking score (higher is better); 0 for upcoming fallback" })
  score!: number;
  @ApiProperty({
    enum: ["neighbors", "trending", "upcoming"],
    description: "neighbors = precomputed similarity; trending/upcoming = cold-start fallback",
  })
  source!: string;
  @ApiPropertyOptional({ type: String, format: "uuid", nullable: true, description: "MERCH only" })
  event_id?: string | null;
  @ApiPropertyOptional({ description: "MERCH only: units available across SKUs at last ingest" })
  available?: number;
}

class RecommendationList {
  @ApiProperty({ type: [RecommendationItem] })
  items!: RecommendationItem[];
}

class CategoryItem {
  @ApiProperty({ example: "pop" })
  slug!: string;
  @ApiProperty({ example: "Pop / V-pop" })
  name!: string;
  @ApiProperty({ description: "Recommendable events (not cancelled, sale not closed)" })
  event_count!: number;
}

class CategoryList {
  @ApiProperty({ type: [CategoryItem] })
  items!: CategoryItem[];
}

const DEFAULT_K = 10;

/**
 * Gợi ý công khai (UC-06, AI-03). Không cần đăng nhập, không trả dữ liệu cá nhân.
 * AI_ENABLED=false thì middleware trả 503 AI_DEGRADED trước khi tới đây (FE ẩn widget).
 */
@ApiTags("recommendations")
@Public()
@Controller()
export class RecommendController {
  constructor(@Inject(RecommendService) private readonly service: RecommendService) {}

  @Get("recommendations/similar")
  @ApiOperation({ summary: "Events similar to an event (hybrid score, cold-start fallback)" })
  @ApiOkResponse({ type: RecommendationList })
  async similar(@Query() query: EventQuery): Promise<RecommendationList> {
    return { items: await this.service.similar(query.event_id, query.k ?? DEFAULT_K) };
  }

  @Get("recommendations/trending")
  @ApiOperation({ summary: "Trending events (time-decayed interactions), optional category" })
  @ApiOkResponse({ type: RecommendationList })
  async trending(@Query() query: TrendingQuery): Promise<RecommendationList> {
    return { items: await this.service.trending(query.k ?? DEFAULT_K, query.category) };
  }

  @Get("recommendations/merch")
  @ApiOperation({ summary: "Merch related to an event, in-stock first" })
  @ApiOkResponse({ type: RecommendationList })
  async merch(@Query() query: EventQuery): Promise<RecommendationList> {
    return { items: await this.service.merch(query.event_id, query.k ?? DEFAULT_K) };
  }

  @Get("categories")
  @ApiTags("categories")
  @ApiOperation({ summary: "Inferred categories with recommendable event counts" })
  @ApiOkResponse({ type: CategoryList })
  async categories(): Promise<CategoryList> {
    return { items: await this.service.categories() };
  }

  @Get("categories/:slug/events")
  @ApiTags("categories")
  @ApiOperation({
    summary: "Events in a category (trending first); scope=all includes closed/past",
  })
  @ApiOkResponse({ type: RecommendationList })
  @ApiNotFoundResponse({ description: "Unknown category (problem+json, CATEGORY_NOT_FOUND)" })
  async categoryEvents(
    @Param() params: SlugParam,
    @Query() query: CategoryEventsQuery,
  ): Promise<RecommendationList> {
    return {
      items: await this.service.categoryEvents(
        params.slug,
        query.k ?? DEFAULT_K,
        query.scope ?? "recommendable",
      ),
    };
  }
}
