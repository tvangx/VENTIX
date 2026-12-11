import { Body, Controller, HttpCode, Post } from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiServiceUnavailableResponse,
  ApiTags,
} from "@nestjs/swagger";
import { Public } from "@ticketing/auth-guard";
import { Type } from "class-transformer";
import { IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from "class-validator";
import { SearchService } from "./search.service";

/** Trần độ dài câu tìm kiếm: đủ cho một câu tự nhiên, chặn prompt phình ăn ngân sách token. */
export const SEARCH_MAX_QUERY_CHARS = 200;
const DEFAULT_K = 10;

class SearchBody {
  @ApiProperty({
    minLength: 1,
    maxLength: SEARCH_MAX_QUERY_CHARS,
    example: "nhạc rock ở Hà Nội cuối tuần này dưới 500k",
    description: "Free-text search; PII is masked before it reaches the LLM",
  })
  @IsString()
  @MaxLength(SEARCH_MAX_QUERY_CHARS)
  @Matches(/[^\s\p{Cc}]/u, { message: "query must not be blank" })
  query!: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 50, default: DEFAULT_K })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  k?: number;
}

class SearchFiltersDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description: "Keyword: artist/event, else city/venue",
  })
  q!: string | null;
  @ApiProperty({ type: String, nullable: true, example: "rock", description: "Category slug" })
  category!: string | null;
  @ApiProperty({
    type: String,
    format: "date",
    nullable: true,
    description: "Inclusive, Vietnam date",
  })
  date_from!: string | null;
  @ApiProperty({
    type: String,
    format: "date",
    nullable: true,
    description: "Inclusive, Vietnam date",
  })
  date_to!: string | null;
  @ApiProperty({ type: Number, nullable: true, description: "Min of the cheapest ticket price" })
  min_price_vnd!: number | null;
  @ApiProperty({ type: Number, nullable: true, description: "Max of the cheapest ticket price" })
  max_price_vnd!: number | null;
}

class SearchItemDto {
  @ApiProperty({ format: "uuid", description: "Event id (event-service)" })
  id!: string;
  @ApiProperty()
  title!: string;
  @ApiProperty({ format: "date-time" })
  start_at!: string;
  @ApiProperty()
  venue_name!: string;
  @ApiProperty({ type: Number, nullable: true })
  min_ticket_price_vnd!: number | null;
  @ApiProperty({ type: String, nullable: true })
  category_slug!: string | null;
}

class SearchResponseDto {
  @ApiProperty({
    enum: ["LLM", "KEYWORD"],
    description: "LLM = filters parsed by the LLM; KEYWORD = keyword fallback (see reason)",
  })
  mode!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    example: "LLM_TIMEOUT",
    description:
      "Why the keyword fallback was used: LLM_* (provider failure/budget) or INVALID_JSON, " +
      "SCHEMA_MISMATCH, UNKNOWN_CATEGORY, UNGROUNDED_KEYWORD, INVALID_RANGE (rejected LLM output)",
  })
  reason!: string | null;
  @ApiProperty({ type: SearchFiltersDto })
  filters!: SearchFiltersDto;
  @ApiProperty({ type: [SearchItemDto], description: "Upcoming events, earliest first" })
  items!: SearchItemDto[];
  @ApiProperty({ type: String, nullable: true })
  model!: string | null;
  @ApiProperty({ type: String, nullable: true })
  prompt_version!: string | null;
}

/** Tìm kiếm ngôn ngữ tự nhiên (UC-06, AI-13). Khách vãng lai dùng được; không lưu câu tìm kiếm. */
@ApiTags("search")
@Public()
@Controller("search")
export class SearchController {
  constructor(private readonly service: SearchService) {}

  @Post("parse")
  @HttpCode(200)
  @ApiOperation({
    summary: "Parse a natural-language query into catalog filters and run the search",
    description:
      "The LLM only extracts filters; output is validated (zod, known category, keyword must appear " +
      "in the query). On any LLM failure the keyword search is used instead.",
  })
  @ApiOkResponse({ type: SearchResponseDto })
  @ApiBadRequestResponse({ description: "Invalid body (problem+json)" })
  @ApiServiceUnavailableResponse({
    description: "AI_DEGRADED when AI_ENABLED=false; CATALOG_UNAVAILABLE when the catalog fails",
  })
  async parse(@Body() body: SearchBody): Promise<SearchResponseDto> {
    return this.service.search(body.query, body.k ?? DEFAULT_K);
  }
}
