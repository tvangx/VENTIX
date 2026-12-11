import {
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from "@nestjs/common";
import {
  ApiAcceptedResponse,
  ApiBearerAuth,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiPropertyOptional,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsInt, IsOptional, IsUUID, Max, Min } from "class-validator";
import { AuthUser, CurrentUser, Roles } from "@ticketing/auth-guard";
import { requestContext } from "@ticketing/common";
import type { SchemaObject } from "@nestjs/swagger/dist/interfaces/open-api-spec.interface";
import { ReconciliationService } from "./reconciliation.service";

class PageQuery {
  @ApiPropertyOptional({ format: "uuid", description: "next_cursor of the previous page" })
  @IsOptional()
  @IsUUID()
  cursor?: string;
  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}
const runView: SchemaObject = {
  type: "object",
  properties: {
    id: { type: "string", format: "uuid" },
    trigger: { type: "string", enum: ["SCHEDULED", "MANUAL"] },
    status: { type: "string", enum: ["RUNNING", "COMPLETED", "ABORTED"] },
    run_at: { type: "string", format: "date-time" },
    finished_at: { type: "string", format: "date-time", nullable: true },
    scanned: { type: "integer" },
    matched: { type: "integer", description: "Gateway agrees with local PENDING state" },
    mismatched: { type: "integer", description: "Discrepancies detected (applied or open)" },
    applied: { type: "integer", description: "Local state corrected through the IPN path" },
    errored: { type: "integer", description: "Gateway answer unusable / call failed" },
    requested_by: { type: "string", format: "uuid", nullable: true },
  },
};
const discrepancyView: SchemaObject = {
  type: "object",
  properties: {
    id: { type: "string", format: "uuid" },
    run_id: { type: "string", format: "uuid" },
    payment_id: { type: "string", format: "uuid" },
    purpose: { type: "string", enum: ["ORDER", "RESALE"] },
    order_id: { type: "string", format: "uuid", nullable: true },
    resale_order_id: { type: "string", format: "uuid", nullable: true },
    provider: { type: "string", enum: ["VNPAY", "MOCK"] },
    kind: {
      type: "string",
      enum: ["STATUS_MISMATCH", "AMOUNT_MISMATCH", "NOT_FOUND_AT_GATEWAY", "GATEWAY_ATTENTION"],
    },
    resolution: { type: "string", enum: ["APPLIED", "OPEN"] },
    local_status: { type: "string" },
    gateway_status: { type: "string" },
    local_amount_vnd: { type: "string", description: "Integer VND" },
    gateway_amount_vnd: { type: "string", nullable: true, description: "Integer VND" },
    seen_count: { type: "integer" },
    last_seen_at: { type: "string", format: "date-time" },
    created_at: { type: "string", format: "date-time" },
  },
};
const page = (item: SchemaObject): SchemaObject => ({
  type: "object",
  properties: {
    items: { type: "array", items: item },
    next_cursor: { type: "string", format: "uuid", nullable: true },
  },
});
const trace = () =>
  requestContext.get()?.traceId ?? requestContext.get()?.requestId ?? "admin-reconciliation";

@ApiTags("admin-payment-reconciliation")
@ApiBearerAuth()
@Roles("ADMIN")
@ApiResponse({ status: 401, description: "JWT required" })
@ApiResponse({
  status: 403,
  description: "Platform-wide ADMIN required (tenant-scoped admin refused)",
})
@Controller("admin/payment-reconciliation")
export class ReconciliationController {
  constructor(private readonly service: ReconciliationService) {}

  @Get("runs")
  @ApiOperation({ summary: "List gateway reconciliation runs, newest first (cursor pagination)" })
  @ApiOkResponse({ schema: page(runView) })
  runs(@CurrentUser() user: AuthUser, @Query() q: PageQuery) {
    return this.service.listRuns(user, q.limit ?? 20, q.cursor);
  }

  @Get("runs/:id/discrepancies")
  @ApiOperation({ summary: "Discrepancies first detected by a run (cursor pagination)" })
  @ApiParam({ name: "id", format: "uuid" })
  @ApiOkResponse({ schema: page(discrepancyView) })
  @ApiResponse({ status: 404, description: "Run not found" })
  discrepancies(
    @CurrentUser() user: AuthUser,
    @Param("id", new ParseUUIDPipe()) id: string,
    @Query() q: PageQuery,
  ) {
    return this.service.listDiscrepancies(user, id, q.limit ?? 20, q.cursor);
  }

  @Post("run")
  @HttpCode(202)
  @ApiOperation({
    summary: "Trigger a reconciliation run now (async; poll /runs). Idempotency-Key required",
  })
  @ApiHeader({ name: "Idempotency-Key", required: true })
  @ApiAcceptedResponse({
    schema: {
      type: "object",
      properties: { id: { type: "string", format: "uuid" }, status: { type: "string" } },
    },
  })
  @ApiResponse({ status: 400, description: "Invalid Idempotency-Key" })
  @ApiResponse({ status: 409, description: "A run is already in progress" })
  @ApiResponse({ status: 422, description: "Idempotency-Key reused for a different request" })
  @ApiResponse({ status: 429, description: "Manual trigger cooldown (retry_after_seconds)" })
  run(@CurrentUser() user: AuthUser, @Headers("idempotency-key") key: string) {
    return this.service.trigger(user, key, trace());
  }
}
