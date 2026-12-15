import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Post, Put, Req } from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { JwtVerifier, Public } from "@ticketing/auth-guard";
import {
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
} from "class-validator";
import type { Request } from "express";
import { optionalAuth, optionalUserId } from "../../common/optional-user";
import {
  ChatFeedbackService,
  FEEDBACK_RATINGS,
  type FeedbackRating,
} from "./chat-feedback.service";
import { ChatService } from "./chat.service";

/** Trần độ dài câu hỏi: đủ cho câu hỏi tự nhiên, chặn prompt phình ăn ngân sách token. */
export const CHAT_MAX_QUESTION_CHARS = 1000;

class ChatBody {
  @ApiProperty({
    minLength: 1,
    maxLength: CHAT_MAX_QUESTION_CHARS,
    example: "Giữ ghế được bao lâu?",
    description: "Free-text question; PII is masked before retrieval, LLM, logs and storage",
  })
  @IsString()
  @MaxLength(CHAT_MAX_QUESTION_CHARS)
  // Phải có ít nhất một ký tự hiển thị: chuỗi chỉ gồm khoảng trắng/ký tự điều khiển (NUL…) bị 400.
  @Matches(/[^\s\p{Cc}]/u, { message: "question must not be blank" })
  question!: string;

  @ApiPropertyOptional({
    format: "uuid",
    description:
      "Session from a previous answer. Unknown, expired or someone else's session starts a new one",
  })
  @IsOptional()
  @IsUUID()
  session_id?: string;

  @ApiPropertyOptional({
    format: "uuid",
    description:
      "Optional public event id currently viewed by the caller (AI-19); enables answering event schedule, venue, capacity, ticket classes and merch",
  })
  @IsOptional()
  @IsUUID()
  event_id?: string;
}

class FeedbackBody {
  @ApiProperty({ format: "uuid", description: "session_id returned with the answer" })
  @IsUUID()
  session_id!: string;

  @ApiProperty({
    type: String,
    enum: FEEDBACK_RATINGS,
    nullable: true,
    description: "up = 👍, down = 👎, null = clear rating; sending again overwrites idempotently",
  })
  @ValidateIf((_obj, value) => value !== null)
  @IsIn(FEEDBACK_RATINGS)
  rating!: FeedbackRating | null;
}

class ChatCitationDto {
  @ApiProperty({ example: "S1", description: "Label used inside the answer text, e.g. [S1]" })
  label!: string;
  @ApiProperty({ format: "uuid" })
  chunk_id!: string;
  @ApiProperty({ format: "uuid" })
  document_id!: string;
  @ApiProperty()
  title!: string;
  @ApiProperty({ type: String, nullable: true })
  heading!: string | null;
  @ApiProperty({ example: "adr-0002", description: "Source label (adr-xxxx, faq, ...)" })
  source!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: "Public link of the source (web route or http URL); null for internal documents",
  })
  source_url!: string | null;
}

class ChatLinkDto {
  @ApiProperty({ example: "Đăng nhập" })
  label!: string;
  @ApiProperty({ example: "/login", description: "Web app route or absolute URL" })
  url!: string;
}

class ChatResponse {
  @ApiProperty({ format: "uuid" })
  session_id!: string;
  @ApiProperty({ format: "uuid", description: "Stored assistant message id" })
  message_id!: string;
  @ApiProperty({ enum: ["PUBLIC_FAQ", "EVENT_INFO", "PERSONAL_ORDER", "OUT_OF_SCOPE"] })
  intent!: string;
  @ApiProperty({
    enum: ["LLM", "RETRIEVAL_ONLY", "REFUSED", "TEMPLATE"],
    description:
      "LLM = grounded answer with valid citations; RETRIEVAL_ONLY = LLM unavailable or answer " +
      "rejected, best passages returned; REFUSED = out of scope / low confidence; TEMPLATE = fixed text",
  })
  answer_mode!: string;
  @ApiProperty()
  answer!: string;
  @ApiProperty({ type: [ChatCitationDto] })
  citations!: ChatCitationDto[];
  @ApiProperty({ type: [ChatLinkDto] })
  links!: ChatLinkDto[];
  @ApiProperty({ description: "true when the question needs a signed-in user (UC-16 A3)" })
  requires_login!: boolean;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: "max(vector/min_vector, lexical/min_lexical); >= 1 means retrieval passed",
  })
  confidence!: number | null;
  @ApiProperty({
    type: String,
    nullable: true,
    example: "LOW_CONFIDENCE",
    description:
      "Why the answer is not a normal LLM answer: INJECTION_SUSPECTED, LOW_CONFIDENCE, " +
      "NO_ANSWER_IN_CONTEXT, CITATION_INVALID, CITATION_MISSING, UNGROUNDED_NUMBER, LLM_*, " +
      "AI_INPUT_TOO_LONG, " +
      "LOGIN_REQUIRED, PERSONAL_LOOKUP_UNAVAILABLE, " +
      "TOOL_TICKETS, TOOL_ORDER, ORDER_NOT_FOUND, ORDER_ID_REQUIRED, TOOL_RATE_LIMITED " +
      "(read-only personal tools, AI-14: shown as a fixed template, never sent to the LLM)",
  })
  reason!: string | null;
  @ApiProperty({ type: String, nullable: true, enum: ["hybrid", "lexical"] })
  retrieval_mode!: string | null;
  @ApiProperty({ type: String, nullable: true })
  model!: string | null;
  @ApiProperty({ type: String, nullable: true, example: "chat-answer.v1+1a2b3c4d" })
  prompt_version!: string | null;
}

/**
 * Trợ lý RAG (UC-16, AI-06). Khách vãng lai dùng được (`@Public`); nếu có Bearer thì JWT phải hợp lệ
 * (401 nếu sai), để biết người hỏi đã đăng nhập hay chưa (A3). AI_ENABLED=false thì middleware trả
 * 503 AI_DEGRADED trước khi tới đây; LLM lỗi thì vẫn 200 ở chế độ chỉ truy xuất.
 */
@ApiTags("chat")
@Public()
@Controller("chat")
export class ChatController {
  constructor(
    private readonly chat: ChatService,
    private readonly feedback: ChatFeedbackService,
    private readonly verifier: JwtVerifier,
  ) {}

  @Post()
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Ask the RAG assistant (guests allowed; JWT optional)",
    description:
      "Answers only from the trusted knowledge base with citations. Questions about the caller's own " +
      "tickets or orders (signed in) use whitelisted read-only lookups with the caller's JWT; results " +
      "are rendered from a fixed template and never sent to the LLM. No Idempotency-Key: a question " +
      "is a query, not a business resource.",
  })
  @ApiOkResponse({ type: ChatResponse })
  @ApiBadRequestResponse({ description: "Validation error (problem+json)" })
  @ApiUnauthorizedResponse({ description: "Authorization header present but invalid" })
  @ApiServiceUnavailableResponse({ description: "AI_DEGRADED when AI_ENABLED=false" })
  async ask(@Body() body: ChatBody, @Req() req: Request): Promise<ChatResponse> {
    const auth = await optionalAuth(this.verifier, req.headers.authorization);
    return this.chat.ask({
      question: body.question,
      sessionId: body.session_id ?? null,
      userId: auth?.userId ?? null,
      accessToken: auth?.accessToken ?? null,
      eventId: body.event_id ?? null,
    });
  }

  @Put("messages/:message_id/feedback")
  @HttpCode(204)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Rate an assistant answer 👍/👎 (guests allowed; JWT optional)",
    description:
      "Sets or clears (rating = null) the rating of one answer in the caller's own active session. " +
      "Idempotent (PUT): sending the same rating again changes nothing, a different rating overwrites.",
  })
  @ApiNoContentResponse({ description: "Rating stored" })
  @ApiBadRequestResponse({ description: "Validation error (problem+json)" })
  @ApiUnauthorizedResponse({ description: "Authorization header present but invalid" })
  @ApiNotFoundResponse({
    description:
      "CHAT_MESSAGE_NOT_FOUND: unknown, expired, not an answer, or another user's session",
  })
  @ApiServiceUnavailableResponse({ description: "AI_DEGRADED when AI_ENABLED=false" })
  async rate(
    @Param("message_id", new ParseUUIDPipe()) messageId: string,
    @Body() body: FeedbackBody,
    @Req() req: Request,
  ): Promise<void> {
    const userId = await optionalUserId(this.verifier, req.headers.authorization);
    await this.feedback.rate({
      messageId,
      sessionId: body.session_id,
      userId,
      rating: body.rating,
    });
  }
}
