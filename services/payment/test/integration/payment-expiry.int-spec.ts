import { randomUUID } from "node:crypto";
import request from "supertest";
import { InboxProcessor } from "@ticketing/outbox-inbox";
import { fixture, Fixture } from "../support/payment";
import { refundInbox } from "../support/refunds";
import { RefundWorker } from "../../src/modules/refunds/refund-worker";
import { ReconciliationService } from "../../src/modules/reconciliation/reconciliation.service";
import { GatewayPaymentState } from "../../src/modules/payments/payment-adapter";
import { checkoutFixture, CheckoutFixture } from "../../../booking/test/support/checkout";
import { sweepExpiredOrders, drainSagaWork } from "../../../booking/src/orders/order-saga";
import { paymentHandler } from "../../../booking/src/messaging/payment.handler";

const GRACE_SEC = 1800;

/** ADR-0036. Mọi mốc thời gian đặt và so bằng đồng hồ DB (đồng hồ VM Docker có thể lệch máy chủ test). */
describe("payment expiry after the hold window (ADR-0036)", () => {
  let f: Fixture;
  let recon: ReconciliationService;
  beforeAll(async () => {
    f = await fixture({
      PAYMENT_RECONCILIATION_PENDING_AFTER_SEC: 0,
      PAYMENT_RECONCILIATION_RECHECK_SEC: 0,
      PAYMENT_RECONCILIATION_RATE_PER_SEC: 100,
      PAYMENT_RECONCILIATION_EXPIRY_GRACE_SEC: GRACE_SEC,
      REFUND_RATE_PER_SEC: 1000000,
    });
    recon = f.app.get(ReconciliationService);
  });
  afterAll(async () => {
    await f?.close();
  });
  afterEach(() => jest.restoreAllMocks());
  // Cô lập từng test: payment PENDING còn lại của test trước không bị quét nữa.
  beforeEach(async () => {
    await f.repo.pool.query(
      "UPDATE payments SET created_at=now()+interval '1 day' WHERE status='PENDING'",
    );
  });

  /** Payment VNPay PENDING có hạn giữ đơn đã qua `expiredFor` giây. */
  async function abandoned(expiredFor = GRACE_SEC + 60) {
    const s = await f.seed();
    expect((await f.post(s.user, s.order, randomUUID(), "VNPAY")).status).toBe(201);
    const id = (await f.row(s.order)).id as string;
    await age(id, expiredFor);
    return { ...s, id };
  }
  const age = (id: string, expiredFor: number) =>
    f.repo.pool.query(
      `UPDATE payments SET created_at=now()-(($2::int+900)*interval '1 second'),
         expires_at=now()-($2::int*interval '1 second'),last_reconciled_at=NULL WHERE id=$1`,
      [id, expiredFor],
    );
  const run = () => recon.runOnce("SCHEDULED", "expiry-test");
  const gateway = (answer: GatewayPaymentState | (() => Promise<GatewayPaymentState>)) =>
    jest
      .spyOn(f.service.vnpay, "queryPayment")
      .mockImplementation(async () => (typeof answer === "function" ? answer() : answer));
  const state = async (id: string) =>
    (await f.repo.pool.query<{ status: string }>("SELECT status FROM payments WHERE id=$1", [id]))
      .rows[0].status;
  const events = async (id: string) =>
    (
      await f.repo.pool.query<{ event_type: string }>(
        "SELECT event_type FROM outbox_events WHERE payload->'data'->>'payment_id'=$1 ORDER BY event_type",
        [id],
      )
    ).rows.map((r) => r.event_type);
  const discrepancies = async (id: string) =>
    (
      await f.repo.pool.query(
        "SELECT kind,resolution,seen_count FROM payment_reconciliation_discrepancies WHERE payment_id=$1 ORDER BY kind",
        [id],
      )
    ).rows;
  /** IPN VNPay đúng chữ ký, đi qua endpoint thật. */
  async function ipn(id: string, over: Record<string, string> = {}): Promise<string> {
    const data: Record<string, string> = {
      vnp_TmnCode: "TESTCODE",
      vnp_TxnRef: id.replace(/-/g, ""),
      vnp_Amount: "10000000",
      vnp_BankCode: "NCB",
      vnp_OrderInfo: "Thanh toan",
      vnp_ResponseCode: "00",
      vnp_TransactionStatus: "00",
      vnp_TransactionNo: String(Math.floor(Math.random() * 1e12) + 1),
      ...over,
    };
    const res = await request(f.app.getHttpServer())
      .get("/v1/payments/vnpay/ipn")
      .query({ ...data, vnp_SecureHash: f.service.vnpay.sign(data) });
    return res.body.RspCode as string;
  }

  it("closes a payment the gateway never saw, resolves the discrepancy and stops scanning it", async () => {
    const p = await abandoned();
    const spy = gateway({ status: "NOT_FOUND" });
    expect(await run()).toMatchObject({ scanned: 1, mismatched: 1, applied: 1, errored: 0 });
    expect(await state(p.id)).toBe("EXPIRED");
    expect(await discrepancies(p.id)).toEqual([
      { kind: "NOT_FOUND_AT_GATEWAY", resolution: "APPLIED", seen_count: 1 },
    ]);
    expect(await events(p.id)).toEqual([]);
    // Chạy lặp: không hỏi cổng nữa, không đổi gì thêm.
    expect(await run()).toMatchObject({ scanned: 0, mismatched: 0 });
    expect(await run()).toMatchObject({ scanned: 0 });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(await discrepancies(p.id)).toHaveLength(1);
  });

  it("resolves a NOT_FOUND discrepancy that an earlier version left OPEN", async () => {
    const p = await abandoned();
    const runId = "00000000-0000-7000-8000-0000000000aa";
    await f.repo.pool.query(
      "INSERT INTO reconciliation_runs(id,run_at,matched,mismatched,details) VALUES($1,now(),0,1,'{}')",
      [runId],
    );
    await f.repo.pool.query(
      `INSERT INTO payment_reconciliation_discrepancies(id,run_id,payment_id,kind,resolution,local_status,gateway_status,local_amount_vnd)
       VALUES($1,$2,$3,'NOT_FOUND_AT_GATEWAY','OPEN','PENDING','NOT_FOUND',100000)`,
      [randomUUID(), runId, p.id],
    );
    gateway({ status: "NOT_FOUND" });
    await run();
    expect(await state(p.id)).toBe("EXPIRED");
    expect(await discrepancies(p.id)).toEqual([
      { kind: "NOT_FOUND_AT_GATEWAY", resolution: "APPLIED", seen_count: 2 },
    ]);
  });

  it("closes a payment the gateway still reports as not completed", async () => {
    const p = await abandoned();
    gateway({ status: "PENDING" });
    expect(await run()).toMatchObject({ scanned: 1, matched: 1, mismatched: 0 });
    expect(await state(p.id)).toBe("EXPIRED");
    expect(await discrepancies(p.id)).toEqual([]);
  });

  it("leaves a payment untouched while still inside the grace period", async () => {
    const p = await abandoned(GRACE_SEC - 120);
    gateway({ status: "NOT_FOUND" });
    expect(await run()).toMatchObject({ scanned: 1, matched: 1, mismatched: 0 });
    expect(await state(p.id)).toBe("PENDING");
    expect(await discrepancies(p.id)).toEqual([]);
  });

  it("keeps PENDING on network errors and unusable answers, then closes once the gateway answers", async () => {
    const p = await abandoned();
    gateway(async () => {
      throw new Error("ECONNRESET");
    });
    expect(await run()).toMatchObject({ scanned: 1, errored: 1, mismatched: 0 });
    expect(await state(p.id)).toBe("PENDING");
    jest.restoreAllMocks();
    gateway({ status: "UNKNOWN", code: "VNPAY_UNVERIFIED_QUERY" });
    expect(await run()).toMatchObject({ errored: 1 });
    expect(await state(p.id)).toBe("PENDING");
    expect(await discrepancies(p.id)).toEqual([]);
    jest.restoreAllMocks();
    gateway({ status: "NOT_FOUND" });
    await run();
    expect(await state(p.id)).toBe("EXPIRED");
  });

  it("never closes a payment that waits for a human (amount mismatch, reversal)", async () => {
    const amount = await abandoned();
    gateway({
      status: "PAID",
      amountVnd: 99000,
      providerTxnId: "14000009",
      paidAt: new Date(),
      reason: "00/00",
    });
    await run();
    jest.restoreAllMocks();
    const reversed = await abandoned();
    await f.repo.pool.query("UPDATE payments SET created_at=now()+interval '1 day' WHERE id=$1", [
      amount.id,
    ]);
    gateway({ status: "ATTENTION", code: "VNPAY_04" });
    await run();
    jest.restoreAllMocks();
    // Lần hỏi sau cổng đổi câu trả lời: vẫn không tự đóng.
    await age(amount.id, GRACE_SEC + 60);
    await age(reversed.id, GRACE_SEC + 60);
    gateway({ status: "NOT_FOUND" });
    await run();
    expect(await state(amount.id)).toBe("PENDING");
    expect(await state(reversed.id)).toBe("PENDING");
    expect(await discrepancies(amount.id)).toEqual([
      expect.objectContaining({ kind: "AMOUNT_MISMATCH", resolution: "OPEN" }),
    ]);
    expect(await discrepancies(reversed.id)).toEqual([
      expect.objectContaining({ kind: "GATEWAY_ATTENTION", resolution: "OPEN" }),
    ]);
  });

  it("accepts a late successful IPN after expiry exactly once", async () => {
    const p = await abandoned();
    gateway({ status: "NOT_FOUND" });
    await run();
    expect(await state(p.id)).toBe("EXPIRED");
    const txn = { vnp_TransactionNo: "14000100" };
    expect(await ipn(p.id, txn)).toBe("00");
    expect(await state(p.id)).toBe("SUCCEEDED");
    expect(await ipn(p.id, txn)).toBe("02");
    expect(await events(p.id)).toEqual(["PaymentSucceeded"]);
    const stored = await f.repo.pool.query(
      "SELECT count(*)::int n FROM payment_transactions WHERE payment_id=$1",
      [p.id],
    );
    expect(stored.rows[0].n).toBe(1);
  });

  it("ignores a late failed IPN and rejects a bad signature", async () => {
    const p = await abandoned();
    gateway({ status: "NOT_FOUND" });
    await run();
    expect(await ipn(p.id, { vnp_ResponseCode: "24", vnp_TransactionStatus: "02" })).toBe("02");
    const forged = await request(f.app.getHttpServer())
      .get("/v1/payments/vnpay/ipn")
      .query({ vnp_TmnCode: "TESTCODE", vnp_SecureHash: "0".repeat(128) });
    expect(forged.body.RspCode).toBe("97");
    expect(await state(p.id)).toBe("EXPIRED");
    expect(await events(p.id)).toEqual([]);
  });

  it("reopens an expired payment when the late IPN amount differs so a human sees it", async () => {
    const p = await abandoned();
    gateway({ status: "NOT_FOUND" });
    await run();
    jest.restoreAllMocks();
    expect(await ipn(p.id, { vnp_Amount: "9900000" })).toBe("04");
    expect(await state(p.id)).toBe("PENDING");
    gateway({
      status: "PAID",
      amountVnd: 99000,
      providerTxnId: "14000101",
      paidAt: new Date(),
      reason: "00/00",
    });
    await run();
    expect(await state(p.id)).toBe("PENDING");
    expect(await discrepancies(p.id)).toEqual([
      expect.objectContaining({ kind: "AMOUNT_MISMATCH", resolution: "OPEN" }),
      expect.objectContaining({ kind: "NOT_FOUND_AT_GATEWAY", resolution: "APPLIED" }),
    ]);
    expect(await events(p.id)).toEqual([]);
  });

  it("an IPN arriving while the gateway is being asked wins over expiry", async () => {
    const p = await abandoned();
    gateway(async () => {
      expect(await ipn(p.id)).toBe("00");
      return { status: "NOT_FOUND" };
    });
    expect(await run()).toMatchObject({ scanned: 1, matched: 1, mismatched: 0 });
    expect(await state(p.id)).toBe("SUCCEEDED");
    expect(await events(p.id)).toEqual(["PaymentSucceeded"]);
    expect(await discrepancies(p.id)).toEqual([]);
  });

  it("concurrent late IPN and reconciliation always end SUCCEEDED with one event", async () => {
    const payments = [];
    for (let i = 0; i < 5; i++) payments.push(await abandoned());
    gateway({ status: "NOT_FOUND" });
    await Promise.all([run(), ...payments.map((p) => ipn(p.id))]);
    for (const p of payments) {
      expect(await state(p.id)).toBe("SUCCEEDED");
      expect(await events(p.id)).toEqual(["PaymentSucceeded"]);
    }
  });

  describe("money collected after the order expired is refunded", () => {
    let bk: CheckoutFixture;
    beforeAll(async () => {
      bk = await checkoutFixture();
    });
    afterAll(async () => {
      await bk?.close();
    });

    it("booking EXPIRED → payment EXPIRED → late IPN → refund → REFUNDED", async () => {
      const s = await bk.seed();
      await bk.hold(s.user, s.event, [s.seat]);
      const order = await bk.service.checkout(s.user, randomUUID(), s.input, "expiry-refund");
      const booked = async (type: string) =>
        (
          await bk.db.pool.query<{ payload: unknown }>(
            "SELECT payload FROM outbox_events WHERE message_key=$1 AND event_type=$2",
            [order.order_id, type],
          )
        ).rows[0].payload;
      expect(await f.inbox.process(f.record(await booked("OrderAwaitingPayment")))).toBe(
        "processed",
      );
      await f.service.create(
        s.user,
        randomUUID(),
        order.order_id,
        "MOCK",
        "127.0.0.1",
        "expiry-refund",
      );
      const id = (await f.row(order.order_id)).id as string;

      // Booking hết hạn đơn (cả fence Redis của fixture phải dịch cùng deadline).
      const [{ expires_at: expired }] = (
        await bk.db.pool.query<{ expires_at: Date }>(
          "UPDATE orders SET expires_at=now()-interval '60 seconds' WHERE id=$1 RETURNING expires_at",
          [order.order_id],
        )
      ).rows;
      await (
        await bk.client.connected()
      ).call(
        "SET",
        `checkout:{evt:${s.event}}:${s.seat}`,
        `H:${s.user}:${expired.getTime()}`,
        "XX",
        "KEEPTTL",
      );
      await bk.repository.db.transaction((exec) => sweepExpiredOrders(exec, 0));
      await drainSagaWork(bk.repository.db, bk.client);
      const orderStatus = async () =>
        (await bk.db.pool.query("SELECT status FROM orders WHERE id=$1", [order.order_id])).rows[0]
          .status as string;
      expect(await orderStatus()).toBe("EXPIRED");

      // Cổng tự động không có giao dịch nào được hoàn tất: coi như khách chưa trả.
      await age(id, GRACE_SEC + 60);
      jest.spyOn(f.service.mock, "queryPayment").mockResolvedValue({ status: "NOT_FOUND" });
      await run();
      expect(await state(id)).toBe("EXPIRED");

      // Cổng báo đã thu tiền muộn.
      await f.service.receive(
        "MOCK",
        {
          paymentId: id,
          amountVnd: Number((await f.row(order.order_id)).amount_vnd),
          providerTxnId: `late-${id}`,
          succeeded: true,
          paidAt: new Date(),
          reason: "00",
        },
        "expiry-refund",
      );
      expect(await state(id)).toBe("SUCCEEDED");
      const paid = (
        await f.repo.pool.query<{ payload: unknown }>(
          "SELECT payload FROM outbox_events WHERE message_key=$1 AND event_type='PaymentSucceeded'",
          [order.order_id],
        )
      ).rows[0].payload;
      const inbox = new InboxProcessor({
        db: bk.repository.db,
        consumerName: "expiry-refund-test",
        handler: paymentHandler,
        maxAttempts: 1,
        deadLetter: async (letter) => {
          throw new Error(letter.error);
        },
      });
      expect(await inbox.process(f.record(paid, "payment.events"))).toBe("processed");
      expect(await orderStatus()).toBe("REFUND_REQUIRED");
      await refundInbox(f).process(f.record(await booked("OrderCancelled")));
      await f.app.get(RefundWorker).tick();
      const completed = (
        await f.repo.pool.query<{ payload: unknown }>(
          "SELECT payload FROM outbox_events WHERE message_key=$1 AND event_type='RefundCompleted'",
          [order.order_id],
        )
      ).rows[0].payload;
      await inbox.process(f.record(completed, "payment.events"));
      expect(await orderStatus()).toBe("REFUNDED");
    });
  });
});
