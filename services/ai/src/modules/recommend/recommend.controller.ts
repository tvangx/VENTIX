import { Controller, Get, Header, Inject, Param, Query } from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { type AuthUser, CurrentUser, Public } from "@ticketing/auth-guard";
import { Type } from "class-transformer";
import { IsIn, IsInt, IsOptional, IsUUID, Matches, Max, Min } from "class-validator";
import { MetricsService } from "../../metrics/metrics";
import { REASON_CODES } from "./for-you";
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

class RecommendationReason {
  @ApiProperty({
    enum: REASON_CODES,
    description:
      "Largest contribution to the hybrid score: SIMILAR_TO (content) / ALSO_BOUGHT (co-purchase) vs an " +
      "event in your history, or TRENDING (popularity, no anchor). CATEGORY / TRENDING / UPCOMING are " +
      "also the cold-start fallback",
  })
  code!: string;
  @ApiProperty({
    example: "Vì bạn đã xem “Đêm nhạc bolero”",
    description: "Vietnamese explanation",
  })
  text!: string;
  @ApiPropertyOptional({
    format: "uuid",
    description: "Event from your history (SIMILAR_TO, ALSO_BOUGHT)",
  })
  anchor_event_id?: string;
  @ApiPropertyOptional({ example: "pop", description: "Preferred category (CATEGORY)" })
  category_slug?: string;
}

class PersonalRecommendationItem extends RecommendationItem {
  @ApiProperty({ type: RecommendationReason })
  reason!: RecommendationReason;
}

class PersonalRecommendationList {
  @ApiProperty({ type: [PersonalRecommendationItem] })
  items!: PersonalRecommendationItem[];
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

/** Đếm lượt trả gợi ý có nội dung (mẫu số CTR xấp xỉ trên dashboard AI-12). */
function served<T extends { items: readonly unknown[] }>(
  metrics: MetricsService,
  surface: "similar" | "trending" | "merch" | "me",
  list: T,
): T {
  if (list.items.length > 0) metrics.recoServed.inc({ surface });
  return list;
}

/**
 * Gợi ý công khai (UC-06, AI-03). Không cần đăng nhập, không trả dữ liệu cá nhân.
 * AI_ENABLED=false thì middleware trả 503 AI_DEGRADED trước khi tới đây (FE ẩn widget).
 */
@ApiTags("recommendations")
@Public()
@Controller()
export class RecommendController {
  constructor(
    @Inject(RecommendService) private readonly service: RecommendService,
    private readonly metrics: MetricsService,
  ) {}

  @Get("recommendations/similar")
  @ApiOperation({ summary: "Events similar to an event (hybrid score, cold-start fallback)" })
  @ApiOkResponse({ type: RecommendationList })
  async similar(@Query() query: EventQuery): Promise<RecommendationList> {
    return served(this.metrics, "similar", {
      items: await this.service.similar(query.event_id, query.k ?? DEFAULT_K),
    });
  }

  @Get("recommendations/trending")
  @ApiOperation({ summary: "Trending events (time-decayed interactions), optional category" })
  @ApiOkResponse({ type: RecommendationList })
  async trending(@Query() query: TrendingQuery): Promise<RecommendationList> {
    return served(this.metrics, "trending", {
      items: await this.service.trending(query.k ?? DEFAULT_K, query.category),
    });
  }

  @Get("recommendations/merch")
  @ApiOperation({ summary: "Merch related to an event, in-stock first" })
  @ApiOkResponse({ type: RecommendationList })
  async merch(@Query() query: EventQuery): Promise<RecommendationList> {
    return served(this.metrics, "merch", {
      items: await this.service.merch(query.event_id, query.k ?? DEFAULT_K),
    });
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

/**
 * "Dành cho bạn" (AI-10, F12). Không có `@Public`: guard JWT toàn cục bắt buộc token (ADR-0026 quyết
 * định 8). Chỉ đọc lịch sử của người gọi (`sub` trong JWT), không nhận id người dùng từ request; phản
 * hồi `no-store` để proxy/trình duyệt dùng chung không lưu sở thích của người này.
 */
@ApiTags("recommendations")
@ApiBearerAuth()
@Controller()
export class PersonalRecommendController {
  constructor(
    @Inject(RecommendService) private readonly service: RecommendService,
    private readonly metrics: MetricsService,
  ) {}

  @Get("recommendations/me")
  @Header("Cache-Control", "private, no-store")
  @ApiOperation({
    summary: "Personalized events for the signed-in user, each with an explanation",
    description:
      "Max hybrid score over your 20 most recent events (views, clicks, purchases); reason from the " +
      "largest score contribution. Falls back to trending in your categories, trending, then upcoming. " +
      "Events you already interacted with are excluded.",
  })
  @ApiOkResponse({ type: PersonalRecommendationList })
  @ApiUnauthorizedResponse({ description: "Missing or invalid Bearer token (problem+json)" })
  @ApiServiceUnavailableResponse({ description: "AI_DEGRADED when AI_ENABLED=false" })
  async me(
    @CurrentUser() user: AuthUser,
    @Query() query: LimitQuery,
  ): Promise<PersonalRecommendationList> {
    return served(this.metrics, "me", {
      items: await this.service.forUser(user.userId, query.k ?? DEFAULT_K),
    });
  }
}
