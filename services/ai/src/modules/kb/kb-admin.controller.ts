import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { Roles } from "@ticketing/auth-guard";
import { Type } from "class-transformer";
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from "class-validator";
import type { KbIndexResult } from "./kb-indexer";
import type { KbDocumentRow } from "./kb.repository";
import { KbService } from "./kb.service";

class KbDocumentBody {
  @ApiProperty({ maxLength: 200, example: "Chính sách giữ ghế" })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @ApiProperty({
    example: "adr-0002",
    description: "Source label (AI_PLAN §7): adr-xxxx, faq, ...",
  })
  @Matches(/^[a-z0-9][a-z0-9-]{1,63}$/)
  source!: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  source_url?: string | null;

  @ApiProperty({
    maxLength: 50_000,
    description: "Markdown; every `## heading` starts a new chunk",
  })
  @IsString()
  @MinLength(1)
  @MaxLength(50_000)
  content!: string;

  @ApiPropertyOptional({
    default: false,
    description: "Only trusted documents are retrieved for the assistant (ADR-0026 decision 7)",
  })
  @IsOptional()
  @IsBoolean()
  trusted?: boolean;

  @ApiPropertyOptional({
    type: String,
    format: "uuid",
    nullable: true,
    description: "null = general FAQ",
  })
  @IsOptional()
  @IsUUID()
  event_id?: string | null;
}

class ListQuery {
  @ApiPropertyOptional({ format: "uuid", description: "Return documents after this id" })
  @IsOptional()
  @IsUUID()
  cursor?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

class ReindexQuery {
  @ApiPropertyOptional({ format: "uuid", description: "Reindex one document; omit for all active" })
  @IsOptional()
  @IsUUID()
  document_id?: string;
}

class KbDocumentSummary {
  @ApiProperty({ format: "uuid" })
  id!: string;
  @ApiProperty({ type: String, format: "uuid", nullable: true })
  event_id!: string | null;
  @ApiProperty()
  title!: string;
  @ApiProperty()
  source!: string;
  @ApiProperty({ type: String, nullable: true })
  source_url!: string | null;
  @ApiProperty()
  trusted!: boolean;
  @ApiProperty({ enum: ["ACTIVE", "ARCHIVED"] })
  status!: string;
  @ApiProperty()
  version!: number;
  @ApiProperty()
  chunk_count!: number;
  @ApiProperty({
    description: "Chunks with an embedding; the rest are searchable by tsvector only",
  })
  embedded_chunk_count!: number;
  @ApiProperty({ format: "date-time" })
  created_at!: string;
  @ApiProperty({ format: "date-time" })
  updated_at!: string;
}

class KbDocumentDetail extends KbDocumentSummary {
  @ApiProperty()
  content!: string;
}

class KbDocumentPage {
  @ApiProperty({ type: [KbDocumentSummary] })
  items!: KbDocumentSummary[];
  @ApiProperty({ type: String, format: "uuid", nullable: true })
  next_cursor!: string | null;
}

class KbIndexResultDto {
  @ApiProperty()
  documents!: number;
  @ApiProperty()
  chunks!: number;
  @ApiProperty()
  embedded_chunks!: number;
  @ApiProperty({
    description: "Documents changed concurrently and skipped (newer write indexes itself)",
  })
  stale_documents!: number;
  @ApiProperty({
    type: String,
    nullable: true,
    description: "Embedding failure reason; chunks are stored for tsvector search only",
  })
  embedding_error!: string | null;
}

class KbPutResponse {
  @ApiProperty({ type: KbDocumentDetail })
  document!: KbDocumentDetail;
  @ApiProperty()
  created!: boolean;
  @ApiProperty({ description: "false when the body equals the stored document (no reindex)" })
  changed!: boolean;
  @ApiProperty({ type: KbIndexResultDto, nullable: true })
  index!: KbIndexResultDto | null;
}

function summary(row: KbDocumentRow): KbDocumentSummary {
  return {
    id: row.id,
    event_id: row.event_id,
    title: row.title,
    source: row.source,
    source_url: row.source_url,
    trusted: row.trusted,
    status: row.status,
    version: row.version,
    chunk_count: row.chunk_count,
    embedded_chunk_count: row.embedded_chunk_count,
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  };
}

function detail(row: KbDocumentRow): KbDocumentDetail {
  return { ...summary(row), content: row.content };
}

const UUID_PIPE = new ParseUUIDPipe({ version: undefined });

/** API quản trị kho tri thức (AI-05). Chỉ ADMIN (JWT kiểm tại service, ADR-0004). */
@ApiTags("admin-kb")
@Roles("ADMIN")
@ApiUnauthorizedResponse({ description: "Missing or invalid JWT (problem+json)" })
@ApiForbiddenResponse({ description: "Requires role ADMIN (problem+json)" })
@Controller("admin/kb")
export class KbAdminController {
  constructor(private readonly kb: KbService) {}

  @Get("documents")
  @ApiOperation({ summary: "List knowledge base documents (cursor pagination by id)" })
  @ApiOkResponse({ type: KbDocumentPage })
  async list(@Query() query: ListQuery): Promise<KbDocumentPage> {
    const page = await this.kb.list(query.cursor ?? null, query.limit ?? 50);
    return { items: page.items.map(summary), next_cursor: page.next_cursor };
  }

  @Get("documents/:id")
  @ApiOperation({ summary: "Get one knowledge base document" })
  @ApiOkResponse({ type: KbDocumentDetail })
  @ApiNotFoundResponse({ description: "KB_DOCUMENT_NOT_FOUND (problem+json)" })
  async get(@Param("id", UUID_PIPE) id: string): Promise<KbDocumentDetail> {
    return detail(await this.kb.get(id));
  }

  @Put("documents/:id")
  @ApiOperation({
    summary: "Create or replace a document (client-chosen id, idempotent) and reindex it",
    description:
      "Replaying the same body is a no-op. Embedding failures do not fail the request: chunks are " +
      "stored for tsvector search and `index.embedding_error` is set.",
  })
  @ApiOkResponse({ type: KbPutResponse })
  @ApiBadRequestResponse({ description: "Validation error (problem+json)" })
  async put(
    @Param("id", UUID_PIPE) id: string,
    @Body() body: KbDocumentBody,
  ): Promise<KbPutResponse> {
    const result = await this.kb.put({
      id,
      eventId: body.event_id ?? null,
      title: body.title.normalize("NFC"),
      source: body.source,
      sourceUrl: body.source_url ?? null,
      content: body.content.normalize("NFC"),
      trusted: body.trusted ?? false,
    });
    return { ...result, document: detail(result.document) };
  }

  @Delete("documents/:id")
  @HttpCode(204)
  @ApiOperation({ summary: "Archive a document and drop its chunks (idempotent)" })
  @ApiNoContentResponse({ description: "Archived" })
  @ApiNotFoundResponse({ description: "KB_DOCUMENT_NOT_FOUND (problem+json)" })
  async archive(@Param("id", UUID_PIPE) id: string): Promise<void> {
    await this.kb.archive(id);
  }

  @Post("reindex")
  @HttpCode(200)
  @ApiOperation({ summary: "Re-chunk and re-embed active documents (one or all)" })
  @ApiOkResponse({ type: KbIndexResultDto })
  @ApiNotFoundResponse({ description: "KB_DOCUMENT_NOT_FOUND (problem+json)" })
  async reindex(@Query() query: ReindexQuery): Promise<KbIndexResult> {
    return this.kb.reindex(query.document_id);
  }
}
