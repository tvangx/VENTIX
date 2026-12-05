import { randomUUID } from "node:crypto";
import request from "supertest";
import { newMessage } from "@ticketing/event-contracts";
import { fixture } from "./ticket";
import { scanFixture } from "./checkin";

export const internalKey = "synthetic_s405_internal_key";

/** Dựng vé của người bán đang FROZEN theo một listing, sẵn sàng nhận ResaleCompleted. */
export async function transferFixture(context: Awaited<ReturnType<typeof fixture>>) {
  const scan = await scanFixture(context);
  const ticketId = scan.ticketIds[0];
  const sellerId = scan.order.data.user_id;
  const listingId = randomUUID();
  const freeze = (release = false, id = listingId, seller = sellerId) =>
    request(context.app.getHttpServer())
      .post(`/v1/internal/tickets/${ticketId}/${release ? "unfreeze" : "freeze"}`)
      .set("X-Internal-Key", internalKey)
      .set("Idempotency-Key", id)
      .send({ listing_id: id, seller_id: seller });
  await freeze().expect(200);
  const completed = (
    overrides: Record<string, unknown> = {},
    tenant: string | undefined = scan.order.tenant_id,
  ) =>
    newMessage(
      "ResaleCompleted",
      {
        resale_order_id: randomUUID(),
        listing_id: listingId,
        ticket_id: ticketId,
        seller_id: sellerId,
        buyer_id: randomUUID(),
        amount_vnd: 120,
        ...overrides,
      },
      { tenant_id: tenant, trace_id: "s405-transfer-trace" },
    );
  const state = async () =>
    (
      await context.repo.pool.query<{
        owner_user_id: string;
        status: string;
        secret_version: number;
      }>("SELECT owner_user_id,status,secret_version FROM tickets WHERE id=$1", [ticketId])
    ).rows[0];
  return { ...scan, ticketId, sellerId, listingId, freeze, completed, state };
}
