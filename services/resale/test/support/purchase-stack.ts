import { randomUUID } from "node:crypto";
import request from "supertest";
import { newMessage } from "@ticketing/event-contracts";
import { listingStack } from "./listing-stack";

export type Stack = Awaited<ReturnType<typeof listingStack>>;

/** Một vé đã niêm yết (ticket thật đã FROZEN) cùng các hàm gọi HTTP/Inbox cho người mua. */
export async function sale(stack: Stack, ask = 120) {
  const seller = await stack.setup();
  const listing = (await seller.create(ask).expect(201)).body as {
    id: string;
    ticket_id: string;
    event_id: string;
  };
  const buyerId = randomUUID();
  const buyerToken = await stack.ticket.token(buyerId);
  const server = stack.resale.app.getHttpServer();
  const purchase = (key = randomUUID(), token = buyerToken, id = listing.id) =>
    request(server)
      .post(`/v1/listings/${id}/purchase`)
      .auth(token, { type: "bearer" })
      .set("Idempotency-Key", key)
      .send();
  const order = async (token = buyerToken) => {
    const created = (await purchase(randomUUID(), token).expect(200)).body as {
      id: string;
      amount_vnd: string;
      status: string;
    };
    return created;
  };
  const succeeded = (
    resaleOrderId: string,
    overrides: Record<string, unknown> = {},
    tenant: string | undefined = seller.order.tenant_id,
  ) =>
    newMessage(
      "PaymentSucceeded",
      {
        payment_id: randomUUID(),
        purpose: "RESALE" as const,
        resale_order_id: resaleOrderId,
        amount_vnd: ask,
        provider: "MOCK" as const,
        provider_txn_id: "s405-txn",
        paid_at: new Date().toISOString(),
        ...overrides,
      },
      { tenant_id: tenant, trace_id: "s405-payment-trace" },
    );
  const pay = (message: object) => stack.deliver(message, "payment.events");
  const sql = async <T extends Record<string, unknown>>(text: string, params: unknown[] = []) =>
    (await stack.resale.repo.pool.query<T>(text, params)).rows;
  const outbox = (type: string, key?: string) =>
    sql<{ payload: Record<string, unknown> }>(
      "SELECT payload FROM outbox_events WHERE event_type=$1 AND ($2::text IS NULL OR message_key=$2) ORDER BY created_at",
      [type, key ?? null],
    );
  const orderRow = async (id: string) =>
    (
      await sql<{ status: string; payment_id: string | null; failure_code: string | null }>(
        "SELECT status,payment_id,failure_code FROM resale_orders WHERE id=$1",
        [id],
      )
    )[0];
  const listingStatus = async () =>
    (await sql<{ status: string }>("SELECT status FROM listings WHERE id=$1", [listing.id]))[0]
      .status;
  return {
    seller,
    listing,
    buyerId,
    buyerToken,
    purchase,
    order,
    succeeded,
    pay,
    sql,
    outbox,
    orderRow,
    listingStatus,
  };
}

/** Đưa một vé đã niêm yết tới đơn COMPLETED với escrow HELD (thanh toán → ResaleCompleted → Ticket → TicketTransferred). */
export async function settle(stack: Stack, current: Awaited<ReturnType<typeof sale>>) {
  const order = await current.order();
  expect(await current.pay(current.succeeded(order.id))).toBe("processed");
  const completed = (await current.outbox("ResaleCompleted")).find(
    (row) => (row.payload.data as { resale_order_id: string }).resale_order_id === order.id,
  )!;
  expect(await stack.ticket.deliver(completed.payload)).toBe("processed");
  const transferred = (
    await stack.ticket.repo.pool.query(
      "SELECT payload FROM outbox_events WHERE event_type='TicketTransferred' AND message_key=$1",
      [current.listing.ticket_id],
    )
  ).rows[0];
  expect(await stack.deliver(transferred.payload)).toBe("processed");
  expect((await current.orderRow(order.id)).status).toBe("COMPLETED");
  const escrow = async () =>
    (
      await current.sql<{
        status: string;
        release_reason: string | null;
        disputed: boolean;
        buyer_checked_in_at: Date | null;
      }>(
        "SELECT status,release_reason,disputed,buyer_checked_in_at FROM escrow_holds WHERE resale_order_id=$1",
        [order.id],
      )
    )[0];
  const endEvent = (hoursAgo: number, version = 1) =>
    current.sql(
      `INSERT INTO resale_events (id,end_at,event_version) VALUES ($1,now()-($2::double precision * interval '1 hour'),$3)
       ON CONFLICT (id) DO UPDATE SET end_at=EXCLUDED.end_at,event_version=EXCLUDED.event_version`,
      [current.listing.event_id, hoursAgo, version],
    );
  return { order, escrow, endEvent };
}
