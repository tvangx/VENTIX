import { Controller, Get, Inject } from "@nestjs/common";
import {
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiServiceUnavailableResponse,
  ApiTags,
} from "@nestjs/swagger";
import { Public } from "@ticketing/auth-guard";
import { EMBEDDER, LLM_CLIENT } from "../../app.tokens";
import type { Embedder } from "../embedding/embedder";
import type { LlmClient } from "../llm/llm.types";

class StatusResponse {
  @ApiProperty({ example: "ok" })
  status!: string;

  @ApiProperty({ example: "gemini-3.5-flash-lite", description: "LLM model in use" })
  llm_model!: string;

  @ApiProperty({ example: "gemini-embedding-2" })
  embedding_model!: string;

  @ApiProperty({ example: 768 })
  embedding_dim!: number;
}

/**
 * Trạng thái công khai của lớp AI để FE quyết định hiện widget. Không lộ ngân sách hay khóa.
 * Khi AI_ENABLED=false, middleware trả 503 AI_DEGRADED trước khi tới đây.
 */
@ApiTags("status")
@Public()
@Controller("status")
export class StatusController {
  constructor(
    @Inject(LLM_CLIENT) private readonly llm: LlmClient,
    @Inject(EMBEDDER) private readonly embedder: Embedder,
  ) {}

  @Get()
  @ApiOperation({ summary: "AI features are enabled; which models are configured" })
  @ApiOkResponse({ type: StatusResponse })
  @ApiServiceUnavailableResponse({
    description: "AI disabled (problem+json, code AI_DEGRADED, header Retry-After)",
  })
  status(): StatusResponse {
    return {
      status: "ok",
      llm_model: this.llm.model,
      embedding_model: this.embedder.model,
      embedding_dim: this.embedder.dim,
    };
  }
}
