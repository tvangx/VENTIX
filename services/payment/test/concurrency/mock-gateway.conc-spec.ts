import { randomUUID } from "node:crypto";
import { fixture, Fixture } from "../support/payment";
import { MockGatewayCore } from "../../src/modules/mock-gateway/mock-gateway.core";
import { MockGatewayService } from "../../src/modules/mock-gateway/mock-gateway.service";
import { ReconciliationService } from "../../src/modules/reconciliation/reconciliation.service";

describe("mock gateway concurrency: signed IPN, return and reconciliation race on one payment", () => {
  let f: Fixture;
  let gateway: MockGatewayService;
  let core: MockGatewayCore;
  beforeAll(async () => {
    f = await fixture({
      PAYMENT_GATEWAY_MODE: "mock",
      VNPAY_ENABLED: "false",
      VNPAY_TMN_CODE: "",
      VNPAY_HASH_SECRET: "",
      MOCK_GATEWAY_FLOW: "interactive",
      VNPAY_RETURN_URL: "http://localhost:5173/payments/return",
      VNPAY_CONFIRM_ON_RETURN: "true",
      PAYMENT_RECONCILIATION_PENDING_AFTER_SEC: 0,
      PAYMENT_RECONCILIATION_RECHECK_SEC: 0,
      PAYMENT_RECONCILIATION_RATE_PER_SEC: 100,
    });
    gateway = f.app.get(MockGatewayService);
    core = f.app.get(MockGatewayCore);
  });
  afterAll(async () => {
    await f?.close();
  });
  async function checkout() {
    const s = await f.seed();
    const created = await f.post(s.user, s.order, randomUUID());
    expect(created.status).toBe(201);
    const row = await f.row(s.order);
    return { ...s, id: row.id as string };
  }
  const count = async (id: string, type: string) =>
    (
      await f.repo.pool.query(
        "SELECT 1 FROM outbox_events WHERE event_type=$1 AND payload->'data'->>'payment_id'=$2",
        [type, id],
      )
    ).rowCount ?? 0;

  it("30 users clicking different scenarios at once: exactly one decision wins and is delivered once", async () => {
    const p = await checkout();
    const txn = await gateway.ensureTransaction(p.id);
    const picks = [
      "SUCCESS",
      "INSUFFICIENT_FUNDS",
      "USER_CANCELLED",
      "SUCCESS_DUPLICATE_IPN",
      "AMOUNT_MISMATCH",
    ] as const;
    const results = await Promise.all(
      Array.from({ length: 30 }, (_, i) => gateway.decide(txn.txn_ref, picks[i % picks.length])),
    );
    expect(results.every((r) => r.ok)).toBe(true);
    const winners = results.filter((r) => r.ok && !r.replayed);
    expect(winners).toHaveLength(1);
    // Mọi người thấy cùng một kết cục (kịch bản của người thắng).
    const scenarios = new Set(results.map((r) => (r.ok ? r.txn.scenario : null)));
    expect(scenarios.size).toBe(1);
    const succeeded = await count(p.id, "PaymentSucceeded");
    const failed = await count(p.id, "PaymentFailed");
    expect(succeeded + failed).toBeLessThanOrEqual(1);
  });

  it("IPN redelivery storm + return confirmation + reconciliation produce one PaymentSucceeded", async () => {
    const p = await checkout();
    const txn = await gateway.ensureTransaction(p.id);
    const decided = await gateway.decide(txn.txn_ref, "SUCCESS_IPN_LOST");
    expect(decided.ok).toBe(true);
    expect((await f.row(p.order)).status).toBe("PENDING");
    await f.repo.pool.query(
      "UPDATE payments SET created_at=now()-interval '1 hour',last_reconciled_at=NULL WHERE id=$1",
      [p.id],
    );
    const decidedTxn = (await core.find(txn.txn_ref))!;
    const returnParams = core.callbackParams(decidedTxn);
    const recon = f.app.get(ReconciliationService);
    await Promise.all([
      ...Array.from({ length: 15 }, async () => {
        await core.requestRedelivery(txn.txn_ref);
        await gateway.deliver(txn.txn_ref);
      }),
      ...Array.from({ length: 10 }, () => f.service.handleReturn(returnParams, "conc-return")),
      ...Array.from({ length: 5 }, () => f.service.handleIpn(returnParams, "conc-ipn")),
      recon.runOnce("MANUAL", "conc-recon"),
    ]);
    expect((await f.row(p.order)).status).toBe("SUCCEEDED");
    expect(await count(p.id, "PaymentSucceeded")).toBe(1);
    expect(await count(p.id, "PaymentFailed")).toBe(0);
    const log = await core.ipnLog(txn.txn_ref);
    // Mọi IPN sau lần đầu đều nhận 02 (đã xác nhận); không có lần nào lỗi 99.
    expect(log.every((r) => r.rsp_code === "00" || r.rsp_code === "02")).toBe(true);
    expect(log.filter((r) => r.rsp_code === "00").length).toBeLessThanOrEqual(1);
  });

  it("20 parallel refund requests with distinct RequestIds refund the gateway transaction once", async () => {
    const p = await checkout();
    const txn = await gateway.ensureTransaction(p.id);
    await gateway.decide(txn.txn_ref, "SUCCESS");
    const paid = (await core.find(txn.txn_ref))!;
    const { pipeSignature, REFUND_REQUEST_FIELDS } =
      await import("../../src/modules/payments/vnpay-adapter");
    const call = (i: number) => {
      const body: Record<string, string> = {
        vnp_RequestId: `req${i}${randomUUID().replace(/-/g, "").slice(0, 20)}`,
        vnp_Version: "2.1.0",
        vnp_Command: "refund",
        vnp_TmnCode: "MOCKTMN1",
        vnp_TransactionType: "02",
        vnp_TxnRef: paid.txn_ref,
        vnp_Amount: String(Number(paid.paid_amount_vnd) * 100),
        vnp_TransactionNo: paid.transaction_no!,
        vnp_TransactionDate: paid.create_date,
        vnp_CreateBy: "conc",
        vnp_CreateDate: "20261211100000",
        vnp_IpAddr: "127.0.0.1",
        vnp_OrderInfo: "conc refund",
      };
      return core.merchantApi({
        ...body,
        vnp_SecureHash: pipeSignature(f.env.MOCK_GATEWAY_HASH_SECRET, body, REFUND_REQUEST_FIELDS),
      });
    };
    const answers = await Promise.all(Array.from({ length: 20 }, (_, i) => call(i)));
    expect(answers.filter((a) => a.vnp_ResponseCode === "00")).toHaveLength(1);
    expect(answers.filter((a) => a.vnp_ResponseCode === "02")).toHaveLength(19);
    expect(await core.refunds(txn.txn_ref)).toHaveLength(1);
  });
});
