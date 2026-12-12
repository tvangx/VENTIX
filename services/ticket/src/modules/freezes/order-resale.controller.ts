import { Controller, Get, Header, Headers, Inject, Param, ParseUUIDPipe } from "@nestjs/common";
import {
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProperty,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { Public } from "@ticketing/auth-guard";
import { ProblemException } from "@ticketing/common";
import { timingSafeEqual } from "node:crypto";
import { ENV } from "../../app.tokens";
import { Env } from "../../config/env.schema";
import { TicketRepository } from "../tickets/ticket.repository";

class ResaleBlockedTicket {
  @ApiProperty({ format: "uuid" }) ticket_id!: string;
  @ApiProperty({
    enum: ["LISTED", "TRANSFERRED"],
    description: "LISTED: đang bị đóng băng cho một tin đăng; TRANSFERRED: đã sang tên qua resale",
  })
  state!: "LISTED" | "TRANSFERRED";
}
class OrderResaleState {
  @ApiProperty({ format: "uuid" }) order_id!: string;
  @ApiProperty({ type: [ResaleBlockedTicket] }) tickets!: ResaleBlockedTicket[];
}

/** API nội bộ cho payment: vé của một đơn gốc có đang/đã bán lại không (chặn hoàn tiền đơn gốc, B-02). */
@ApiTags("internal-order-resale")
@ApiHeader({ name: "X-Internal-Key", required: true })
@ApiUnauthorizedResponse({ description: "Internal service key required" })
@Public()
@Controller("internal/orders/:orderId")
export class OrderResaleController {
  constructor(
    private readonly tickets: TicketRepository,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Get("resale-state")
  @Header("Cache-Control", "private, no-store")
  @ApiOperation({
    summary: "List tickets of an order that are listed for resale or were transferred by resale",
  })
  @ApiParam({ name: "orderId", format: "uuid" })
  @ApiOkResponse({ type: OrderResaleState })
  async state(
    @Param("orderId", ParseUUIDPipe) orderId: string,
    @Headers("x-internal-key") internalKey: string,
  ): Promise<OrderResaleState> {
    const expected = Buffer.from(this.env.INTERNAL_API_KEY ?? "");
    const supplied = Buffer.from(internalKey ?? "");
    if (
      expected.length === 0 ||
      supplied.length !== expected.length ||
      !timingSafeEqual(expected, supplied)
    )
      throw new ProblemException("UNAUTHORIZED", 401, "Internal service key required");
    // TRANSFERRED ưu tiên: vé đã sang tên không còn thuộc người mua đơn gốc.
    const rows = await this.tickets.db.transaction((executor) =>
      executor.query<{ ticket_id: string; state: "LISTED" | "TRANSFERRED" }>(
        `SELECT t.id AS ticket_id,
          CASE WHEN EXISTS (SELECT 1 FROM ticket_transfers x WHERE x.ticket_id=t.id)
            THEN 'TRANSFERRED' ELSE 'LISTED' END AS state
        FROM tickets t WHERE t.order_id=$1::uuid AND (
          EXISTS (SELECT 1 FROM ticket_transfers x WHERE x.ticket_id=t.id)
          OR EXISTS (SELECT 1 FROM ticket_freezes f WHERE f.ticket_id=t.id AND f.status='FROZEN'))
        ORDER BY t.id`,
        [orderId],
      ),
    );
    return { order_id: orderId.toLowerCase(), tickets: rows };
  }
}
