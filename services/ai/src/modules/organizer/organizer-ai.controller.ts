import { Body, Controller, Headers, HttpCode, Param, ParseUUIDPipe, Post } from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
} from "@nestjs/swagger";
import { type AuthUser, CurrentUser, Roles } from "@ticketing/auth-guard";
import { ProblemException } from "@ticketing/common";
import { IsOptional, IsString, Matches, MaxLength } from "class-validator";
import { OrganizerAiService } from "./organizer-ai.service";

const NOT_BLANK = /[^\s\p{Cc}]/u;

class DescriptionDraftBody {
  @ApiProperty({ minLength: 1, maxLength: 255, example: "Đêm nhạc Mùa Đông 2026" })
  @IsString()
  @MaxLength(255)
  @Matches(NOT_BLANK, { message: "title must not be blank" })
  title!: string;

  @ApiProperty({ minLength: 1, maxLength: 255, example: "Nhà hát Hòa Bình, TP.HCM" })
  @IsString()
  @MaxLength(255)
  @Matches(NOT_BLANK, { message: "venue must not be blank" })
  venue!: string;

  @ApiPropertyOptional({ example: "rock", description: "Category slug (GET /v1/categories)" })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  category?: string;
}

const MODE = {
  enum: ["LLM", "TEMPLATE"],
  description: "LLM = text written by the LLM; TEMPLATE = fixed fallback text (see reason)",
};
const REASON = {
  type: String,
  nullable: true,
  example: "UNGROUNDED_NUMBER",
  description:
    "Why the template was used: UNGROUNDED_NUMBER (a digit or number word not in the input), " +
    "INVALID_PLACEHOLDER / MISLABELED_FIGURE (sales summary only), EMPTY_OUTPUT, " +
    "or LLM_* (provider failure/budget)",
};

class DescriptionDraftDto {
  @ApiProperty(MODE) mode!: string;
  @ApiProperty(REASON) reason!: string | null;
  @ApiProperty({ description: "Draft description; the organizer must review and edit it" })
  text!: string;
  @ApiProperty({ enum: [true] }) is_draft!: true;
  @ApiProperty() notice!: string;
  @ApiProperty({ type: String, nullable: true }) model!: string | null;
  @ApiProperty({ type: String, nullable: true }) prompt_version!: string | null;
}

class SalesFiguresDto {
  @ApiProperty({ minimum: 0 }) tickets_sold!: number;
  @ApiProperty({ minimum: 0 }) ticket_gross_vnd!: number;
  @ApiProperty({ minimum: 0 }) merch_gross_vnd!: number;
  @ApiProperty({ minimum: 0 }) gross_vnd!: number;
  @ApiProperty({ minimum: 0 }) net_vnd!: number;
  @ApiProperty({ minimum: 0 }) vat_vnd!: number;
}

class SalesSummaryDto {
  @ApiProperty({ format: "uuid" }) event_id!: string;
  @ApiProperty() title!: string;
  @ApiProperty(MODE) mode!: string;
  @ApiProperty(REASON) reason!: string | null;
  @ApiProperty({
    description: "Summary; the LLM writes placeholders only and the server fills in `figures`",
  })
  text!: string;
  @ApiProperty({ type: SalesFiguresDto, description: "Totals computed from finance stats" })
  figures!: SalesFiguresDto;
  @ApiProperty() notice!: string;
  @ApiProperty({ type: String, nullable: true }) model!: string | null;
  @ApiProperty({ type: String, nullable: true }) prompt_version!: string | null;
}

/** Access token đã được JwtAuthGuard toàn cục kiểm; chỉ tách ra để gọi finance thay người dùng. */
function bearer(header: string | undefined): string {
  const [scheme, token] = (header ?? "").split(" ");
  if (scheme?.toLowerCase() !== "bearer" || !token) {
    throw new ProblemException("UNAUTHORIZED", 401, "Thiếu access token");
  }
  return token;
}

/** Trợ giúp ban tổ chức (F19, AI-15). Bắt buộc JWT có role ORGANIZER hoặc ADMIN. */
@ApiTags("organizer")
@ApiBearerAuth()
@Roles("ORGANIZER", "ADMIN")
@ApiResponse({ status: 401, description: "Missing or invalid JWT (problem+json)" })
@ApiForbiddenResponse({ description: "Wrong role, or event of another organizer (problem+json)" })
@ApiResponse({ status: 429, description: "AI_RATE_LIMITED (per user, per minute)" })
@Controller("organizer")
export class OrganizerAiController {
  constructor(private readonly service: OrganizerAiService) {}

  @Post("description-draft")
  @HttpCode(200)
  @ApiOperation({
    summary: "Draft an event description from title, venue and category",
    description:
      "Returns a draft only (never saved). Numbers not present in the input are rejected and a " +
      "fixed template is returned instead; any LLM failure also returns the template.",
  })
  @ApiOkResponse({ type: DescriptionDraftDto })
  @ApiBadRequestResponse({ description: "Invalid body or UNKNOWN_CATEGORY (problem+json)" })
  @ApiServiceUnavailableResponse({ description: "AI_DEGRADED when AI_ENABLED=false" })
  async draft(
    @Body() body: DescriptionDraftBody,
    @CurrentUser() user: AuthUser,
  ): Promise<DescriptionDraftDto> {
    return this.service.draftDescription(user.userId, body);
  }

  @Post("events/:id/sales-summary")
  @HttpCode(200)
  @ApiOperation({
    summary: "Summarize ticket sales of one event in plain Vietnamese",
    description:
      "Figures come from finance (called with the caller's JWT, so finance enforces the tenant). " +
      "The LLM only phrases them; if the text has any number not in `figures`, a template is used.",
  })
  @ApiOkResponse({ type: SalesSummaryDto })
  @ApiNotFoundResponse({ description: "EVENT_NOT_FOUND" })
  @ApiServiceUnavailableResponse({
    description: "AI_DEGRADED when AI_ENABLED=false; FINANCE_UNAVAILABLE when finance fails",
  })
  async salesSummary(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Headers("authorization") authorization: string | undefined,
  ): Promise<SalesSummaryDto> {
    return this.service.salesSummary(user.userId, bearer(authorization), id);
  }
}
