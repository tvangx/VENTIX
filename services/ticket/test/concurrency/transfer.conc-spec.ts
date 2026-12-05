import { randomUUID } from "node:crypto";
import { fixture } from "../support/ticket";
import { transferFixture, internalKey } from "../support/resale-transfer";
import { newMessage } from "@ticketing/event-contracts";

describe("S-405 transfer races", () => {
  it("50 duplicate ResaleCompleted deliveries change ownership exactly once", async () => {
    const context = await fixture({ INTERNAL_API_KEY: internalKey });
    try {
      const setup = await transferFixture(context);
      const sale = setup.completed();
      const outcomes = await Promise.all(
        Array.from({ length: 50 }, () => context.deliver({ ...sale, message_id: randomUUID() })),
      );
      expect(outcomes.every((outcome) => outcome === "processed")).toBe(true);
      expect(await setup.state()).toMatchObject({
        owner_user_id: sale.data.buyer_id,
        status: "ACTIVE",
        secret_version: 2,
      });
      const counts = await context.repo.pool.query(
        `SELECT (SELECT count(*) FROM ticket_transfers WHERE ticket_id=$1::uuid)::int AS transfers,
         (SELECT count(*) FROM outbox_events WHERE event_type='TicketTransferred' AND message_key=$1::text)::int AS events,
         (SELECT count(*) FROM ticket_secrets WHERE ticket_id=$1::uuid AND revoked_at IS NULL)::int AS active_secrets`,
        [setup.ticketId],
      );
      expect(counts.rows[0]).toEqual({ transfers: 1, events: 1, active_secrets: 1 });
    } finally {
      await context.close();
    }
  });

  it("50 competing buyers for one listing: one transfer wins, the rest are dead-lettered", async () => {
    const context = await fixture({ INTERNAL_API_KEY: internalKey });
    try {
      const setup = await transferFixture(context);
      const sales = Array.from({ length: 50 }, () => setup.completed());
      const outcomes = await Promise.all(sales.map((sale) => context.deliver(sale)));
      expect(outcomes.filter((outcome) => outcome === "processed")).toHaveLength(1);
      expect(outcomes.filter((outcome) => outcome === "dead-lettered")).toHaveLength(49);
      const winner = sales[outcomes.indexOf("processed")];
      expect((await setup.state()).owner_user_id).toBe(winner.data.buyer_id);
      expect(
        (
          await context.repo.pool.query("SELECT 1 FROM ticket_transfers WHERE ticket_id=$1", [
            setup.ticketId,
          ])
        ).rowCount,
      ).toBe(1);
    } finally {
      await context.close();
    }
  });

  it("transfer racing an order cancellation never leaves a usable secret on a revoked ticket", async () => {
    const context = await fixture({ INTERNAL_API_KEY: internalKey });
    try {
      for (let round = 0; round < 10; round++) {
        const setup = await transferFixture(context);
        const cancel = newMessage(
          "OrderCancelled",
          {
            order_id: setup.order.data.order_id,
            event_id: setup.order.data.event_id,
            reason: "USER_CANCELLED",
          },
          { tenant_id: setup.order.tenant_id },
        );
        await Promise.all([context.deliver(setup.completed()), context.deliver(cancel)]);
        const state = await setup.state();
        const active = await context.repo.pool.query(
          "SELECT 1 FROM ticket_secrets WHERE ticket_id=$1 AND revoked_at IS NULL",
          [setup.ticketId],
        );
        // Hoặc vé đã chuyển rồi bị thu hồi, hoặc bị thu hồi trước nên chuyển quyền bị từ chối.
        expect(state.status).toBe("REVOKED");
        expect(active.rowCount).toBe(0);
      }
    } finally {
      await context.close();
    }
  });
});
