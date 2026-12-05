import { Inject, Injectable } from "@nestjs/common";
import { ProblemException, requestContext } from "@ticketing/common";
import { newMessage } from "@ticketing/event-contracts";
import { OutboxService } from "@ticketing/outbox-inbox";
import { createHash } from "node:crypto";
import { z } from "zod";
import { ENV } from "../../app.tokens";
import { Env } from "../../config/env.schema";
import { ListingRepository } from "../listings/listing.repository";
import { ResaleOrderView, toOrderView } from "./resale-order.dto";
import { ResaleOrderRepository } from "./resale-order.repository";

const PG_UNIQUE_VIOLATION = "23505";

@Injectable()
export class ResaleOrderService {
  private readonly outbox = new OutboxService();
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly listings: ListingRepository,
    private readonly orders: ResaleOrderRepository,
  ) {}

  /**
   * Tạo đơn mua. Giá và người bán luôn lấy từ listing phía server, client chỉ gửi listing_id.
   * Khóa vé (advisory) → khóa listing: cùng thứ tự với hủy listing và consumer thanh toán.
   */
  async purchase(buyerId: string, key: string, listingId: string): Promise<ResaleOrderView> {
    if (!z.string().uuid().safeParse(key).success)
      throw new ProblemException(
        "IDEMPOTENCY_KEY_REQUIRED",
        400,
        "A UUID Idempotency-Key is required",
      );
    const requestKey = key.toLowerCase();
    const id = listingId.toLowerCase();
    const fingerprint = createHash("sha256")
      .update(JSON.stringify({ listing_id: id }))
      .digest("hex");
    try {
      return await this.listings.db.transaction(async (executor) => {
        const ticketId = await this.orders.listingTicket(executor, id);
        if (!ticketId)
          throw new ProblemException("LISTING_NOT_FOUND", 404, "Listing is unavailable");
        await this.listings.lockTicket(executor, ticketId);
        const existing = await this.orders.byRequest(executor, buyerId, requestKey);
        if (existing) {
          if (existing.fingerprint !== fingerprint)
            throw new ProblemException(
              "IDEMPOTENCY_KEY_REUSED",
              409,
              "Request key was used with different input",
            );
          return toOrderView(existing);
        }
        const listing = await this.orders.lockListing(executor, id);
        if (!listing)
          throw new ProblemException("LISTING_NOT_FOUND", 404, "Listing is unavailable");
        if (listing.status !== "ACTIVE")
          throw new ProblemException("LISTING_NOT_AVAILABLE", 409, "Listing is no longer for sale");
        if (listing.seller_id === buyerId)
          throw new ProblemException(
            "CANNOT_BUY_OWN_LISTING",
            422,
            "A seller cannot buy their own listing",
          );
        if (await this.orders.invalidated(executor, listing.ticket_id))
          throw new ProblemException(
            "TICKET_NOT_AVAILABLE",
            409,
            "Ticket was revoked or checked in",
          );
        if (await this.orders.liveOrder(executor, listing.id))
          throw new ProblemException(
            "LISTING_RESERVED",
            409,
            "Another buyer has an open order for this listing",
          );
        const order = await this.orders.insert(executor, {
          listing,
          buyerId,
          requestKey,
          fingerprint,
          ttlSeconds: this.env.RESALE_ORDER_TTL_SECONDS,
        });
        const context = requestContext.get();
        await this.outbox.add(
          executor,
          newMessage(
            "ResaleOrderAwaitingPayment",
            {
              resale_order_id: order.id,
              listing_id: order.listing_id,
              buyer_id: order.buyer_id,
              event_id: order.event_id,
              amount_vnd: Number(order.amount_vnd),
              expires_at: order.expires_at.toISOString(),
            },
            {
              trace_id: context?.traceId ?? context?.requestId ?? order.id,
              tenant_id: order.organizer_id ?? undefined,
            },
          ),
          order.id,
        );
        return toOrderView(order);
      });
    } catch (error) {
      // Lưới an toàn cuối: unique index một đơn còn hiệu lực mỗi listing.
      if ((error as { code?: string }).code === PG_UNIQUE_VIOLATION)
        throw new ProblemException(
          "LISTING_RESERVED",
          409,
          "Another buyer has an open order for this listing",
        );
      throw error;
    }
  }

  async get(userId: string, orderId: string): Promise<ResaleOrderView> {
    const row = await this.listings.db.transaction((executor) =>
      this.orders.visibleTo(executor, orderId.toLowerCase(), userId),
    );
    if (!row) throw new ProblemException("RESALE_ORDER_NOT_FOUND", 404, "Order is unavailable");
    return toOrderView(row);
  }

  async expireDue(limit = 100): Promise<number> {
    return (
      await this.listings.db.transaction((executor) => this.orders.expireDue(executor, limit))
    ).length;
  }
}
