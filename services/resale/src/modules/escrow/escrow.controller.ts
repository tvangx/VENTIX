import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { AuthUser, CurrentUser, Roles } from "@ticketing/auth-guard";
import {
  DisputePage,
  DisputeQuery,
  DisputeView,
  OpenDisputeRequest,
  ResolveDisputeRequest,
} from "./escrow.dto";
import { EscrowService } from "./escrow.service";

@ApiTags("resale-disputes")
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: "JWT required" })
@ApiBadRequestResponse({ description: "Invalid input" })
@Controller()
export class EscrowController {
  constructor(private readonly escrow: EscrowService) {}

  @Post("resale-orders/:orderId/disputes")
  @Header("Cache-Control", "private, no-store")
  @ApiOperation({
    summary:
      "Open a dispute on a resale order while its escrow is held; an open dispute blocks release",
  })
  @ApiParam({ name: "orderId", format: "uuid" })
  @ApiHeader({
    name: "Idempotency-Key",
    required: true,
    schema: { type: "string", format: "uuid" },
  })
  @ApiCreatedResponse({ type: DisputeView })
  @ApiNotFoundResponse({ description: "Order absent or belongs to other users" })
  @ApiConflictResponse({
    description: "ESCROW_NOT_HELD, DISPUTE_ALREADY_OPEN or request key reused",
  })
  open(
    @CurrentUser() user: AuthUser,
    @Headers("idempotency-key") key: string,
    @Param("orderId", ParseUUIDPipe) orderId: string,
    @Body() body: OpenDisputeRequest,
  ): Promise<DisputeView> {
    return this.escrow.openDispute(user, orderId, key, body.reason);
  }
}

@ApiTags("admin-resale-disputes")
@ApiBearerAuth()
@Roles("ADMIN")
@ApiUnauthorizedResponse({ description: "JWT required" })
@ApiForbiddenResponse({ description: "ADMIN role required" })
@ApiBadRequestResponse({ description: "Invalid input" })
@Controller("admin/resale-disputes")
export class AdminEscrowController {
  constructor(private readonly escrow: EscrowService) {}

  @Get()
  @Header("Cache-Control", "private, no-store")
  @ApiOperation({ summary: "List resale disputes (ADMIN with organizer_id sees only its own)" })
  @ApiOkResponse({ type: DisputePage })
  list(@CurrentUser() user: AuthUser, @Query() query: DisputeQuery): Promise<DisputePage> {
    return this.escrow.list(user, query);
  }

  @Post(":disputeId/resolve")
  @Header("Cache-Control", "private, no-store")
  @ApiOperation({
    summary:
      "Resolve an open dispute: RELEASE pays the seller; REFUND refunds the buyer and revokes the ticket once Payment completes. Leaving it OPEN keeps the escrow held",
  })
  @ApiParam({ name: "disputeId", format: "uuid" })
  @ApiCreatedResponse({ type: DisputeView })
  @ApiNotFoundResponse({ description: "Dispute absent or outside the admin's tenant" })
  @ApiConflictResponse({ description: "DISPUTE_NOT_OPEN or concurrent change" })
  resolve(
    @CurrentUser() user: AuthUser,
    @Param("disputeId", ParseUUIDPipe) disputeId: string,
    @Body() body: ResolveDisputeRequest,
  ): Promise<DisputeView> {
    return this.escrow.resolve(user, disputeId, body.decision, body.resolution);
  }
}
