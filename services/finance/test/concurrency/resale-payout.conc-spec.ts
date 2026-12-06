import { randomBytes, randomUUID } from "node:crypto";
import request from "supertest";
import { newMessage } from "@ticketing/event-contracts";
import { fixture } from "../support/finance";

describe("S-501 payout resale: đua duyệt/chi trả", () => {
  it("50 deliveries of one release accrue once; 20 competing pays record one transfer and one ledger disbursement", async () => {
    const f = await fixture(true, {
      FINANCE_BANK_ENCRYPTION_KEYS: JSON.stringify({ k1: randomBytes(32).toString("base64") }),
      FINANCE_BANK_ACTIVE_KEY_ID: "k1",
    });
    try {
      const server = f.app.getHttpServer();
      const admin = await f.token(["ADMIN"]);
      const seller = await f.token(["USER"]);
      const sellerId = JSON.parse(Buffer.from(seller.split(".")[1], "base64url").toString()).sub;
      await request(server)
        .put("/v1/me/payout-account")
        .set("Authorization", `Bearer ${seller}`)
        .send({
          bank_code: "VCB",
          bank_name: "Vietcombank",
          account_holder_name: "NGUYEN VAN A",
          account_number: "0123456789",
        })
        .expect(200);
      const message = newMessage(
        "ResaleEscrowReleased",
        {
          escrow_id: randomUUID(),
          resale_order_id: randomUUID(),
          listing_id: randomUUID(),
          payment_id: randomUUID(),
          seller_id: sellerId,
          amount_vnd: 120000,
          reason: "EVENT_ENDED" as const,
        },
        { tenant_id: randomUUID() },
      );
      const outcomes = await Promise.all(
        Array.from({ length: 50 }, () =>
          f.inbox.process(f.record({ ...message, message_id: randomUUID() })),
        ),
      );
      expect(outcomes.every((outcome) => outcome === "processed")).toBe(true);
      const payouts = (
        await f.repo.pool.query("SELECT id FROM resale_payouts WHERE escrow_id=$1", [
          message.data.escrow_id,
        ])
      ).rows;
      expect(payouts).toHaveLength(1);
      const id = payouts[0].id;
      expect(
        (
          await f.repo.pool.query(
            "SELECT 1 FROM ledger_transactions WHERE order_id=$1 AND kind='RESALE_ACCRUAL'",
            [id],
          )
        ).rowCount,
      ).toBe(1);

      const approvals = await Promise.all(
        Array.from({ length: 20 }, (_, index) =>
          request(server)
            .post(`/v1/admin/resale-payouts/${id}/approve`)
            .set("Authorization", `Bearer ${admin}`)
            .set("Idempotency-Key", `approve-${index}`)
            .send(),
        ),
      );
      expect(approvals.filter((response) => response.status === 201)).toHaveLength(1);
      expect(approvals.filter((response) => response.status === 409)).toHaveLength(19);

      // Cấp tiền mặt rồi chi trả song song với 20 khóa khác nhau và 20 lần cùng một khóa.
      await request(server)
        .put("/v1/admin/finance/platform-account")
        .set("Authorization", `Bearer ${admin}`)
        .send({
          bank_code: "VCB",
          bank_name: "Vietcombank",
          account_holder_name: "CONG TY VENTIX",
          account_number: "990011223344",
          gateway_provider: "VNPAY",
        })
        .expect(200);
      await request(server)
        .post("/v1/admin/finance/settlements")
        .set("Authorization", `Bearer ${admin}`)
        .set("Idempotency-Key", "fund")
        .send({
          provider: "VNPAY",
          amount_vnd: "120000",
          bank_reference: "VNP-FUND-1",
          period_end: "2026-10-03T00:00:00.000Z",
        })
        .expect(201);
      const pay = (key: string) =>
        request(server)
          .post(`/v1/admin/resale-payouts/${id}/pay`)
          .set("Authorization", `Bearer ${admin}`)
          .set("Idempotency-Key", key)
          .send({ bank_reference: "FT26340099999" });
      const payments = await Promise.all([
        ...Array.from({ length: 20 }, (_, index) => pay(`pay-distinct-${index}`)),
        ...Array.from({ length: 20 }, () => pay("pay-same-key")),
      ]);
      const created = payments.filter((response) => response.status === 201);
      // Chỉ các lệnh tới trước khi PAID mới thành công; mọi thành công là cùng một payout PAID, còn lại 409.
      expect(created.length).toBeGreaterThanOrEqual(1);
      expect(
        created.every((response) => response.body.status === "PAID" && response.body.id === id),
      ).toBe(true);
      expect(
        payments
          .filter((response) => response.status !== 201)
          .every((response) => response.status === 409),
      ).toBe(true);
      expect(
        (
          await f.repo.pool.query(
            "SELECT 1 FROM ledger_transactions WHERE order_id=$1 AND kind='RESALE_PAYOUT_DISBURSED'",
            [id],
          )
        ).rowCount,
      ).toBe(1);
      const row = (
        await f.repo.pool.query("SELECT status,bank_reference FROM resale_payouts WHERE id=$1", [
          id,
        ])
      ).rows[0];
      expect(row).toEqual({ status: "PAID", bank_reference: "FT26340099999" });
    } finally {
      await f.close();
    }
  });
});
