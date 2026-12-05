import { randomUUID } from "node:crypto";
import request from "supertest";
import { EscrowService } from "../../src/modules/escrow/escrow.service";
import { listingStack } from "../support/listing-stack";
import { sale, settle } from "../support/purchase-stack";

describe("S-501 release races", () => {
  it("dispute racing the release job: either released with the dispute refused, or disputed and held — never both", async () => {
    const stack = await listingStack();
    try {
      const service = stack.resale.app.get(EscrowService);
      for (let round = 0; round < 10; round++) {
        const current = await sale(stack);
        const done = await settle(stack, current);
        await done.endEvent(48);
        const [dispute] = await Promise.all([
          request(stack.resale.app.getHttpServer())
            .post(`/v1/resale-orders/${done.order.id}/disputes`)
            .auth(current.buyerToken, { type: "bearer" })
            .set("Idempotency-Key", randomUUID())
            .send({ reason: "race" }),
          service.releaseDue(),
        ]);
        const escrow = await done.escrow();
        if (dispute.status === 201)
          expect(escrow).toMatchObject({ status: "HELD", disputed: true });
        else {
          expect(dispute.status).toBe(409);
          expect(escrow).toMatchObject({ status: "RELEASED", disputed: false });
        }
      }
    } finally {
      await stack.close();
    }
  });

  it("20 parallel release jobs release each due escrow exactly once with one audit record", async () => {
    const stack = await listingStack();
    try {
      const service = stack.resale.app.get(EscrowService);
      const sales = [];
      for (let index = 0; index < 5; index++) {
        const current = await sale(stack);
        const done = await settle(stack, current);
        await done.endEvent(48);
        sales.push({ current, done });
      }
      const counts = await Promise.all(Array.from({ length: 20 }, () => service.releaseDue()));
      expect(counts.reduce((sum, count) => sum + count, 0)).toBe(5);
      for (const { current, done } of sales) {
        expect((await done.escrow()).status).toBe("RELEASED");
        const audits = (await current.outbox("AuditRecorded")).filter(
          (row) =>
            (row.payload.data as { action: string }).action === "RESALE_ESCROW_RELEASED" &&
            (row.payload.data as { after_state: { resale_order_id: string } }).after_state
              .resale_order_id === done.order.id,
        );
        expect(audits).toHaveLength(1);
      }
    } finally {
      await stack.close();
    }
  });
});
