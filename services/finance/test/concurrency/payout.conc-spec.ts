import { randomBytes, randomUUID } from "node:crypto";
import request from "supertest";
import { newMessage } from "@ticketing/event-contracts";
import { fixture } from "../support/finance";

const TEST_KEY = randomBytes(32).toString("base64");

describe("T-406 Concurrency 50 tác vụ (Payout, Settlement & Refund)", () => {
  let f: Awaited<ReturnType<typeof fixture>>;

  beforeAll(async () => {
    f = await fixture(true, {
      PLATFORM_FEE_RATE: "0.05",
      PAYOUT_HOLD_HOURS: "0",
      FINANCE_BANK_ENCRYPTION_KEYS: JSON.stringify({ k1: TEST_KEY }),
      FINANCE_BANK_ACTIVE_KEY_ID: "k1",
    });
  });

  afterAll(async () => {
    await f?.close();
  });

  async function seedEndedEventWithOrders(orderCount: number, unitGross = 110000) {
    const eventId = randomUUID();
    const organizerId = randomUUID();
    const ticketClassId = randomUUID();
    await f.deliver(
      newMessage(
        "EventApproved",
        {
          event_id: eventId,
          organizer_id: organizerId,
          title: "Conc Event",
          start_at: "2026-10-01T10:00:00.000Z",
          end_at: "2026-10-02T10:00:00.000Z",
          event_version: 1,
          seat_map_version: 1,
          ticket_classes: [
            {
              id: ticketClassId,
              name: "GA",
              price_vnd: unitGross,
              capacity: 5000,
              kind: "GA",
            },
          ],
          sale_phases: [],
        },
        { version: 2 },
      ),
    );
    const orders: Array<{ orderId: string; paymentId: string; gross: number }> = [];
    for (let i = 0; i < orderCount; i++) {
      const orderId = randomUUID();
      const paymentId = randomUUID();
      await f.deliver(
        newMessage("OrderConfirmed", {
          order_id: orderId,
          user_id: randomUUID(),
          event_id: eventId,
          payment_id: paymentId,
          items: [
            {
              order_item_id: randomUUID(),
              item_type: "TICKET_GA",
              ref_id: ticketClassId,
              quantity: 1,
              unit_price_vnd: unitGross,
            },
          ],
          ticket_amount_vnd: unitGross,
          merch_amount_vnd: 0,
          total_amount_vnd: unitGross,
          confirmed_at: "2026-10-01T12:00:00.000Z",
        }),
      );
      orders.push({ orderId, paymentId, gross: unitGross });
    }
    const orgToken = await f.token(["ORGANIZER"], organizerId);
    await request(f.app.getHttpServer())
      .put("/v1/organizer/payout-accounts/default")
      .set("Authorization", `Bearer ${orgToken}`)
      .send({
        bank_code: "VCB",
        bank_name: "Vietcombank",
        account_holder_name: "CONC ORG",
        account_number: "112233445566",
      })
      .expect(200);
    return { eventId, organizerId, ticketClassId, orgToken, orders };
  }

  it("50 request tạo payout, 50 approve, 50 settlement và 50 pay song song đều an toàn tuyệt đối", async () => {
    const adminToken = await f.token(["ADMIN"]);
    await request(f.app.getHttpServer())
      .put("/v1/admin/finance/platform-account")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        bank_code: "VCB",
        bank_name: "Vietcombank",
        account_holder_name: "VENTIX PLATFORM",
        account_number: "998877665544",
        gateway_provider: "VNPAY",
      })
      .expect(200);

    // 10 đơn x 110,000 = 1,100,000 gross (1,000,000 net -> fee 50,000 -> organizer 950,000)
    const ev = await seedEndedEventWithOrders(10, 110000);

    // 1. 50 tạo payout song song với 50 Idempotency-Key khác nhau -> đúng 1 thành công
    const createResults = await Promise.all(
      Array.from({ length: 50 }, (_, i) =>
        request(f.app.getHttpServer())
          .post(`/v1/organizer/events/${ev.eventId}/payouts`)
          .set("Authorization", `Bearer ${ev.orgToken}`)
          .set("Idempotency-Key", `conc-create-${ev.eventId}-${i}`)
          .send({}),
      ),
    );
    const createdOk = createResults.filter((r) => r.status === 201);
    const createdConflict = createResults.filter((r) => r.status === 409);
    expect(createdOk).toHaveLength(1);
    expect(createdConflict).toHaveLength(49);
    const payoutId = createdOk[0].body.id as string;

    // 2. 50 approve song song -> đúng 1 thành công, đúng 1 PAYOUT_ACCRUAL
    const approveResults = await Promise.all(
      Array.from({ length: 50 }, (_, i) =>
        request(f.app.getHttpServer())
          .post(`/v1/admin/payouts/${payoutId}/approve`)
          .set("Authorization", `Bearer ${adminToken}`)
          .set("Idempotency-Key", `conc-approve-${payoutId}-${i}`)
          .send({}),
      ),
    );
    expect(approveResults.filter((r) => r.status === 201)).toHaveLength(1);
    expect(approveResults.filter((r) => r.status === 409)).toHaveLength(49);
    expect(
      (
        await f.repo.pool.query(
          "SELECT id FROM ledger_transactions WHERE order_id=$1 AND kind='PAYOUT_ACCRUAL'",
          [payoutId],
        )
      ).rowCount,
    ).toBe(1);

    // 3. 50 settlement song song, mỗi cái 110,000 (tổng PROVIDER_RECEIVABLE = 1,100,000) -> đúng 10 thành công, 40 bị 409
    const settleResults = await Promise.all(
      Array.from({ length: 50 }, (_, i) =>
        request(f.app.getHttpServer())
          .post("/v1/admin/finance/settlements")
          .set("Authorization", `Bearer ${adminToken}`)
          .set("Idempotency-Key", `conc-settle-${i}`)
          .send({
            provider: "VNPAY",
            amount_vnd: "110000",
            bank_reference: `CONC-REF-${i}`,
            period_end: "2026-10-05T00:00:00.000Z",
          }),
      ),
    );
    expect(settleResults.filter((r) => r.status === 201)).toHaveLength(10);
    expect(settleResults.filter((r) => r.status === 409)).toHaveLength(40);

    // 4. 50 pay song song -> đúng 1 thành công, đúng 1 PAYOUT_DISBURSED
    const payResults = await Promise.all(
      Array.from({ length: 50 }, (_, i) =>
        request(f.app.getHttpServer())
          .post(`/v1/admin/payouts/${payoutId}/pay`)
          .set("Authorization", `Bearer ${adminToken}`)
          .set("Idempotency-Key", `conc-pay-${payoutId}-${i}`)
          .send({ transfer_mode: "MANUAL_BANK", bank_reference: `CONC-PAY-${i}` }),
      ),
    );
    expect(payResults.filter((r) => r.status === 201)).toHaveLength(1);
    expect(payResults.filter((r) => r.status === 409)).toHaveLength(49);
    expect(
      (
        await f.repo.pool.query(
          "SELECT id FROM ledger_transactions WHERE order_id=$1 AND kind='PAYOUT_DISBURSED'",
          [payoutId],
        )
      ).rowCount,
    ).toBe(1);

    // Sổ cái cân đối 100% và không âm quỹ sàn
    const overview = await request(f.app.getHttpServer())
      .get("/v1/admin/finance/overview")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(overview.body.ledger.provider_receivable_vnd).toBe("0");
    expect(overview.body.ledger.platform_cash_vnd).toBe("150000"); // 100,000 VAT + 50,000 fee
    expect(overview.body.ledger.organizer_payable_vnd).toBe("0");

    const { rows: unbalanced } = await f.repo.pool.query(
      "SELECT txn_id FROM ledger_entries GROUP BY txn_id HAVING sum(debit_vnd) <> sum(credit_vnd)",
    );
    expect(unbalanced).toEqual([]);
  });

  it("RefundCompleted và tạo payout chạy song song cùng sự kiện không deadlock, sổ cái luôn cân đối", async () => {
    const ev = await seedEndedEventWithOrders(20, 110000);
    const refundHalf = ev.orders.slice(0, 10);

    const [payoutRes, ...refundOutcomes] = await Promise.all([
      request(f.app.getHttpServer())
        .post(`/v1/organizer/events/${ev.eventId}/payouts`)
        .set("Authorization", `Bearer ${ev.orgToken}`)
        .set("Idempotency-Key", `race-create-${ev.eventId}`)
        .send({}),
      ...refundHalf.map((o) =>
        f.deliver(
          newMessage("RefundCompleted", {
            refund_id: randomUUID(),
            payment_id: o.paymentId,
            order_id: o.orderId,
            amount_vnd: o.gross,
          }),
        ),
      ),
    ]);

    expect(payoutRes.status).toBe(201);
    expect(refundOutcomes).toEqual(Array(10).fill("processed"));

    // Nếu payout đã nhặt bất kỳ đơn nào bị hoàn sau đó thì payout PHẢI đã tự động chuyển ON_HOLD
    const { rows: refundedInPayout } = await f.repo.pool.query(
      "SELECT count(*)::int AS cnt FROM revenue_records WHERE payout_id=$1 AND reversed_at IS NOT NULL",
      [payoutRes.body.id],
    );
    const { rows: payoutState } = await f.repo.pool.query(
      "SELECT status FROM payouts WHERE id=$1",
      [payoutRes.body.id],
    );
    if (refundedInPayout[0].cnt > 0) {
      expect(payoutState[0].status).toBe("ON_HOLD");
    } else {
      expect(payoutState[0].status).toBe("PENDING_APPROVAL");
    }

    const { rows: unbalanced } = await f.repo.pool.query(
      "SELECT txn_id FROM ledger_entries GROUP BY txn_id HAVING sum(debit_vnd) <> sum(credit_vnd)",
    );
    expect(unbalanced).toEqual([]);
  });
});
