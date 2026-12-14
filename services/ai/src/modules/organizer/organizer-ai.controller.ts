import { Body, Controller, HttpCode, Post } from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
} from "@nestjs/swagger";
import { type AuthUser, CurrentUser, Roles } from "@ticketing/auth-guard";
import { IsOptional, IsString, Matches, MaxLength } from "class-validator";
import { OrganizerAiService } from "./organizer-ai.service";
import { STYLE_PROMPT_MAX_CHARS, USER_PROMPT_MAX_CHARS } from "./organizer-drafts";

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

  @ApiPropertyOptional({
    maxLength: USER_PROMPT_MAX_CHARS,
    example:
      "Viết giọng trẻ trung, nhấn mạnh không gian acoustic gần gũi có khách mời Hoàng Dũng, mở cửa 19h, liệt kê điểm nổi bật bằng gạch đầu dòng",
    description:
      "Optional freeform instructions/notes from the organizer (ideas, lineup, highlights, schedule, tone, structure)",
  })
  @IsOptional()
  @IsString()
  @MaxLength(USER_PROMPT_MAX_CHARS)
  prompt?: string;

  @ApiPropertyOptional({
    maxLength: STYLE_PROMPT_MAX_CHARS,
    deprecated: true,
    example: "Sôi động, trẻ trung",
    description: "Legacy alias for `prompt`; prefer `prompt` for new callers",
  })
  @IsOptional()
  @IsString()
  @MaxLength(STYLE_PROMPT_MAX_CHARS)
  style_prompt?: string;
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
    "INJECTION_SUSPECTED (input/prompt triggered injection guardrail), EMPTY_OUTPUT, " +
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

/** Trợ giúp ban tổ chức (F19, AI-15): nháp mô tả sự kiện. Bắt buộc JWT có role ORGANIZER hoặc ADMIN. */
@ApiTags("organizer")
@ApiBearerAuth()
@Roles("ORGANIZER", "ADMIN")
@ApiResponse({ status: 401, description: "Missing or invalid JWT (problem+json)" })
@ApiForbiddenResponse({ description: "Wrong role (problem+json)" })
@ApiResponse({ status: 429, description: "AI_RATE_LIMITED (per user, per minute)" })
@Controller("organizer")
export class OrganizerAiController {
  constructor(private readonly service: OrganizerAiService) {}

  @Post("description-draft")
  @HttpCode(200)
  @ApiOperation({
    summary: "Draft an event description from title, venue, category and optional freeform prompt",
    description:
      "Returns a draft only (never saved). Optional `prompt` lets the organizer describe ideas, " +
      "lineup, highlights, tone, and structure naturally. Numbers present in the organizer's input " +
      "(title/venue/category/prompt) are allowed, while invented numbers or suspected prompt " +
      "injections fall back to a fixed template; any LLM failure also returns the template.",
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
}
