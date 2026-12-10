import { Body, Controller, HttpCode, Post, Req } from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { JwtVerifier, Public } from "@ticketing/auth-guard";
import { ProblemException } from "@ticketing/common";
import { IsOptional, IsString, IsUUID, Matches, MaxLength } from "class-validator";
import type { Request } from "express";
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
  @ApiProperty({ enum: ["PUBLIC_FAQ", "PERSONAL_ORDER", "OUT_OF_SCOPE"] })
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
      "LOGIN_REQUIRED, PERSONAL_LOOKUP_UNAVAILABLE",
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
    private readonly verifier: JwtVerifier,
  ) {}

  @Post()
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Ask the RAG assistant (guests allowed; JWT optional)",
    description:
      "Answers only from the trusted knowledge base with citations. No Idempotency-Key: a question " +
      "is a query, not a business resource.",
  })
  @ApiOkResponse({ type: ChatResponse })
  @ApiBadRequestResponse({ description: "Validation error (problem+json)" })
  @ApiUnauthorizedResponse({ description: "Authorization header present but invalid" })
  @ApiServiceUnavailableResponse({ description: "AI_DEGRADED when AI_ENABLED=false" })
  async ask(@Body() body: ChatBody, @Req() req: Request): Promise<ChatResponse> {
    const userId = await this.optionalUserId(req.headers.authorization);
    return this.chat.ask({
      question: body.question,
      sessionId: body.session_id ?? null,
      userId,
    });
  }

  /** Không có header → khách; có header thì phải là Bearer hợp lệ (không âm thầm hạ thành khách). */
  private async optionalUserId(header: string | undefined): Promise<string | null> {
    if (header === undefined) return null;
    const [scheme, token] = header.split(" ");
    if (scheme?.toLowerCase() !== "bearer" || !token) {
      throw new ProblemException("UNAUTHORIZED", 401, "Thiếu access token");
    }
    return (await this.verifier.verify(token)).userId;
  }
}
