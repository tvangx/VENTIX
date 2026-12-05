import {
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from "@nestjs/swagger";
import { AuthUser, CurrentUser } from "@ticketing/auth-guard";
import { ResaleOrderView } from "./resale-order.dto";
import { ResaleOrderService } from "./resale-order.service";

@ApiTags("resale-orders")
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: "JWT required" })
@ApiBadRequestResponse({ description: "Invalid input" })
@Controller()
export class ResaleOrderController {
  constructor(private readonly orders: ResaleOrderService) {}

  @Post("listings/:listingId/purchase")
  @HttpCode(200)
  @Header("Cache-Control", "private, no-store")
  @ApiOperation({
    summary:
      "Create a purchase order for an active listing at the server-side asking price; pay it through payment-service with resale_order_id",
  })
  @ApiParam({ name: "listingId", format: "uuid" })
  @ApiHeader({
    name: "Idempotency-Key",
    required: true,
    schema: { type: "string", format: "uuid" },
  })
  @ApiOkResponse({ type: ResaleOrderView })
  @ApiNotFoundResponse({ description: "Listing absent" })
  @ApiConflictResponse({
    description:
      "Listing no longer for sale (LISTING_NOT_AVAILABLE), reserved by another buyer (LISTING_RESERVED), ticket revoked/checked in (TICKET_NOT_AVAILABLE), or request key reused",
  })
  @ApiUnprocessableEntityResponse({ description: "Seller cannot buy their own listing" })
  purchase(
    @CurrentUser() user: AuthUser,
    @Headers("idempotency-key") key: string,
    @Param("listingId", ParseUUIDPipe) listingId: string,
  ): Promise<ResaleOrderView> {
    return this.orders.purchase(user.userId, key, listingId);
  }

  @Get("resale-orders/:orderId")
  @Header("Cache-Control", "private, no-store")
  @ApiOperation({ summary: "Read a resale order as its buyer or seller" })
  @ApiParam({ name: "orderId", format: "uuid" })
  @ApiOkResponse({ type: ResaleOrderView })
  @ApiNotFoundResponse({ description: "Order absent or belongs to other users" })
  get(
    @CurrentUser() user: AuthUser,
    @Param("orderId", ParseUUIDPipe) orderId: string,
  ): Promise<ResaleOrderView> {
    return this.orders.get(user.userId, orderId);
  }
}
