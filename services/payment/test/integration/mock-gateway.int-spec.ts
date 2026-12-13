import { randomUUID } from "node:crypto";
import request from "supertest";
import { newMessage } from "@ticketing/event-contracts";
import { InboxProcessor } from "@ticketing/outbox-inbox";
import { fixture, Fixture } from "../support/payment";
import { refundHandler } from "../../src/modules/refunds/refund.handler";
import { RefundWorker } from "../../src/modules/refunds/refund-worker";
import { ReconciliationService } from "../../src/modules/reconciliation/reconciliation.service";
import { MockGatewayCore } from "../../src/modules/mock-gateway/mock-gateway.core";
import { MockGatewayService } from "../../src/modules/mock-gateway/mock-gateway.service";
import { SCENARIO_NAMES, ScenarioName } from "../../src/modules/mock-gateway/scenarios";

const MOCK_ENV = {
  PAYMENT_GATEWAY_MODE: "mock",
  VNPAY_ENABLED: "false",
  VNPAY_TMN_CODE: "",
  VNPAY_HASH_SECRET: "",
  DEMO_TOOLS_ENABLED: "true",
  MOCK_PAYMENT_ENABLED: "true",
  MOCK_GATEWAY_FLOW: "interactive",
  MOCK_GATEWAY_PUBLIC_URL: "http://localhost:8000/api/payment/v1/mock-gateway",
  VNPAY_RETURN_URL: "http://localhost:5173/payments/return",
  PAYMENT_RECONCILIATION_PENDING_AFTER_SEC: 0,
  PAYMENT_RECONCILIATION_RECHECK_SEC: 0,
  PAYMENT_RECONCILIATION_RATE_PER_SEC: 100,
  PAYMENT_RECONCILIATION_MANUAL_COOLDOWN_SEC: 0,
  REFUND_RATE_PER_SEC: 1000000,
};

const decode = (html: string) => html.replace(/&amp;/g, "&").replace(/&quot;/g, '"');
const gatewayPath = (url: string) => {
  const u = new URL(url);
  return `${u.pathname.replace(/^.*\/v1/, "/v1")}${u.search}`;
};

describe("mock payment gateway (ADR-0035)", () => {
  let f: Fixture;
  let gateway: MockGatewayService;
  let core: MockGatewayCore;
  let recon: ReconciliationService;
  beforeAll(async () => {
    f = await fixture(MOCK_ENV);
    gateway = f.app.get(MockGatewayService);
    core = f.app.get(MockGatewayCore);
    recon = f.app.get(ReconciliationService);
  });
  afterAll(async () => {
    await f?.close();
  });
  beforeEach(async () => {
    // Mỗi test chỉ quét payment của chính nó.
    await f.repo.pool.query(
      "UPDATE payments SET created_at=now()+interval '1 day',last_reconciled_at=now() WHERE status='PENDING'",
    );
    await core.updateSettings({ refund_outcome: "SUCCESS", ipn_delay_sec: 45 });
  });

  async function checkout() {
    const s = await f.seed();
    const created = await f.post(s.user, s.order, randomUUID());
    if (created.status !== 201)
      throw new Error(`payment create failed: ${created.status} ${created.text}`);
    const row = await f.row(s.order);
    return { ...s, id: row.id as string, url: created.body.redirect_url as string };
  }
  const state = async (id: string) =>
    (await f.repo.pool.query("SELECT status FROM payments WHERE id=$1", [id])).rows[0]
      .status as string;
  const events = async (id: string, type: string) =>
    (
      await f.repo.pool.query(
        "SELECT payload FROM outbox_events WHERE event_type=$1 AND payload->'data'->>'payment_id'=$2",
        [type, id],
      )
    ).rows.map((r) => r.payload);
  const discrepancies = async (id: string) =>
    (
      await f.repo.pool.query(
        "SELECT kind,resolution,local_amount_vnd::text,gateway_amount_vnd::text FROM payment_reconciliation_discrepancies WHERE payment_id=$1",
        [id],
      )
    ).rows;
  const ipnCodes = async (id: string) => {
    const txn = await core.findByPayment(id);
    return txn ? (await core.ipnLog(txn.txn_ref)).map((r) => r.rsp_code) : [];
  };
  const pick = async (p: { id: string; url: string }, scenario: ScenarioName) => {
    const txn = await gateway.ensureTransaction(p.id);
    const result = await gateway.decide(txn.txn_ref, scenario);
    expect(result.ok).toBe(true);
    return result;
  };
  const reconcile = () => recon.runOnce("MANUAL", "test");

  it("creates a signed, VNPay-shaped URL that points at the mock page and leaves the payment PENDING", async () => {
    const p = await checkout();
    const url = new URL(p.url);
    expect(url.origin + url.pathname).toBe(
      "http://localhost:8000/api/payment/v1/mock-gateway/paymentv2/vpcpay.html",
    );
    expect(url.searchParams.get("vnp_TmnCode")).toBe("MOCKTMN1");
    expect(url.searchParams.get("vnp_Amount")).toBe("10000000");
    expect(core.signer.verifySigned(Object.fromEntries(url.searchParams))).not.toBeNull();
    expect(await state(p.id)).toBe("PENDING");
    expect((await f.row(p.order)).mock_data).toEqual({ flow: "interactive" });
    expect(await core.findByPayment(p.id)).toBeNull(); // chưa ai mở trang cổng
  });

  it("serves the checkout page, rejects a tampered URL and ignores forged decisions", async () => {
    const p = await checkout();
    const page = await request(f.app.getHttpServer()).get(gatewayPath(p.url)).expect(200);
    expect(page.text).toContain("Thanh toán thành công");
    expect(page.text).toContain("CỔNG THANH TOÁN GIẢ LẬP");
    const tampered = gatewayPath(p.url).replace("vnp_Amount=10000000", "vnp_Amount=100");
    await request(f.app.getHttpServer()).get(tampered).expect(400);
    const txn = (await core.findByPayment(p.id))!;
    // Không có/ sai token → từ chối, giao dịch không đổi.
    await request(f.app.getHttpServer())
      .post("/v1/mock-gateway/paymentv2/decide")
      .type("form")
      .send({ txn_ref: txn.txn_ref, scenario: "SUCCESS", token: "0".repeat(64) })
      .expect(400);
    expect((await core.find(txn.txn_ref))?.status).toBe("CREATED");
    expect(await state(p.id)).toBe("PENDING");
  });

  it("SUCCESS from the page: signed IPN confirms the payment once and the browser return verifies", async () => {
    const p = await checkout();
    const page = await request(f.app.getHttpServer()).get(gatewayPath(p.url)).expect(200);
    const token = /name="token" value="([a-f0-9]{64})"/.exec(page.text)![1];
    const txnRef = /name="txn_ref" value="([a-f0-9]{32})"/.exec(page.text)![1];
    const result = await request(f.app.getHttpServer())
      .post("/v1/mock-gateway/paymentv2/decide")
      .type("form")
      .send({ txn_ref: txnRef, scenario: "SUCCESS", token })
      .expect(200);
    expect(await state(p.id)).toBe("SUCCEEDED");
    const [succeeded] = await events(p.id, "PaymentSucceeded");
    expect(succeeded.data).toMatchObject({
      provider: "MOCK",
      amount_vnd: 100000,
      order_id: p.order,
    });
    expect(succeeded.data.provider_txn_id).toMatch(/^\d{8}$/);
    expect(await ipnCodes(p.id)).toEqual(["00"]);
    // Trang kết quả chuyển trình duyệt về vnp_ReturnUrl kèm tham số đã ký.
    const returnTo = decode(/url=([^"]+)"/.exec(result.text)![1]);
    expect(returnTo.startsWith("http://localhost:5173/payments/return?")).toBe(true);
    const verified = await request(f.app.getHttpServer())
      .get(`/v1/payments/vnpay/return${new URL(returnTo).search}`)
      .expect(200);
    expect(verified.body).toEqual({ signature_valid: true, provider_succeeded: true });
    // Bấm lại cùng nút: trả kết quả cũ, không sinh event mới.
    await request(f.app.getHttpServer())
      .post("/v1/mock-gateway/paymentv2/decide")
      .type("form")
      .send({ txn_ref: txnRef, scenario: "INSUFFICIENT_FUNDS", token })
      .expect(200);
    expect(await state(p.id)).toBe("SUCCEEDED");
    expect(await events(p.id, "PaymentFailed")).toHaveLength(0);
  });

  it.each(["INSUFFICIENT_FUNDS", "USER_CANCELLED"] as const)(
    "%s fails the payment through the IPN path",
    async (scenario) => {
      const p = await checkout();
      await pick(p, scenario);
      expect(await state(p.id)).toBe("FAILED");
      expect(await events(p.id, "PaymentFailed")).toHaveLength(1);
      expect(await events(p.id, "PaymentSucceeded")).toHaveLength(0);
      expect(await ipnCodes(p.id)).toEqual(["00"]);
    },
  );

  it("SUCCESS_DUPLICATE_IPN: the second IPN is answered 02 and nothing is emitted twice", async () => {
    const p = await checkout();
    await pick(p, "SUCCESS_DUPLICATE_IPN");
    expect(await state(p.id)).toBe("SUCCEEDED");
    expect(await ipnCodes(p.id)).toEqual(["00", "02"]);
    expect(await events(p.id, "PaymentSucceeded")).toHaveLength(1);
    // Callback đến trễ lần nữa (demo): vẫn 02.
    const txn = (await core.findByPayment(p.id))!;
    await core.requestRedelivery(txn.txn_ref);
    await gateway.deliver(txn.txn_ref);
    expect(await ipnCodes(p.id)).toEqual(["00", "02", "02"]);
    expect(await events(p.id, "PaymentSucceeded")).toHaveLength(1);
  });

  it("SUCCESS_IPN_DELAYED: stays PENDING until the scheduled IPN is due", async () => {
    const p = await checkout();
    await pick(p, "SUCCESS_IPN_DELAYED");
    expect(await state(p.id)).toBe("PENDING");
    expect(await gateway.tick()).toBe(0); // chưa tới hạn
    expect(await state(p.id)).toBe("PENDING");
    await f.repo.pool.query(
      "UPDATE mock_gateway_transactions SET ipn_due_at=now()-interval '1 second' WHERE payment_id=$1",
      [p.id],
    );
    expect(await gateway.tick()).toBe(1);
    expect(await state(p.id)).toBe("SUCCEEDED");
    expect(await ipnCodes(p.id)).toEqual(["00"]);
  });

  it("SUCCESS_IPN_LOST: no IPN ever arrives; gateway reconciliation (querydr) repairs it via the IPN path", async () => {
    const p = await checkout();
    await pick(p, "SUCCESS_IPN_LOST");
    expect(await state(p.id)).toBe("PENDING");
    expect(await ipnCodes(p.id)).toEqual([]);
    await f.repo.pool.query(
      "UPDATE payments SET created_at=now()-interval '1 hour',last_reconciled_at=NULL WHERE id=$1",
      [p.id],
    );
    const run = await reconcile();
    expect(run).toMatchObject({ scanned: 1, mismatched: 1, applied: 1, errored: 0 });
    expect(await state(p.id)).toBe("SUCCEEDED");
    expect(await discrepancies(p.id)).toEqual([
      expect.objectContaining({ kind: "STATUS_MISMATCH", resolution: "APPLIED" }),
    ]);
    expect(await events(p.id, "PaymentSucceeded")).toHaveLength(1);
  });

  it("AMOUNT_MISMATCH: IPN refused with 04, payment is not applied, reconciliation opens a discrepancy", async () => {
    const p = await checkout();
    await pick(p, "AMOUNT_MISMATCH");
    expect(await state(p.id)).toBe("PENDING");
    expect((await ipnCodes(p.id))[0]).toBe("04");
    await f.repo.pool.query(
      "UPDATE payments SET created_at=now()-interval '1 hour',last_reconciled_at=NULL WHERE id=$1",
      [p.id],
    );
    await reconcile();
    expect(await state(p.id)).toBe("PENDING");
    expect(await discrepancies(p.id)).toEqual([
      expect.objectContaining({
        kind: "AMOUNT_MISMATCH",
        resolution: "OPEN",
        local_amount_vnd: "100000",
        gateway_amount_vnd: "99000",
      }),
    ]);
    expect(await events(p.id, "PaymentSucceeded")).toHaveLength(0);
  });

  it("REVERSAL: reconciliation flags GATEWAY_ATTENTION and does not apply anything", async () => {
    const p = await checkout();
    await pick(p, "REVERSAL");
    await f.repo.pool.query(
      "UPDATE payments SET created_at=now()-interval '1 hour',last_reconciled_at=NULL WHERE id=$1",
      [p.id],
    );
    await reconcile();
    expect(await state(p.id)).toBe("PENDING");
    expect(await discrepancies(p.id)).toEqual([
      expect.objectContaining({ kind: "GATEWAY_ATTENTION", resolution: "OPEN" }),
    ]);
  });

  it("an abandoned link that the gateway never saw is closed once expired past the grace", async () => {
    const p = await checkout();
    await f.repo.pool.query(
      "UPDATE payments SET created_at=now()-interval '2 hour',expires_at=now()-interval '1 hour',last_reconciled_at=NULL WHERE id=$1",
      [p.id],
    );
    await reconcile();
    expect(await discrepancies(p.id)).toEqual([
      expect.objectContaining({ kind: "NOT_FOUND_AT_GATEWAY", resolution: "APPLIED" }),
    ]);
    expect(await state(p.id)).toBe("EXPIRED");
  });

  it("an opened page left undecided past the grace is closed on the gateway's PENDING answer", async () => {
    const p = await checkout();
    await request(f.app.getHttpServer()).get(gatewayPath(p.url)).expect(200);
    await f.repo.pool.query(
      "UPDATE payments SET created_at=now()-interval '2 hour',expires_at=now()-interval '1 hour',last_reconciled_at=NULL WHERE id=$1",
      [p.id],
    );
    expect(await reconcile()).toMatchObject({ scanned: 1, matched: 1, mismatched: 0 });
    expect(await state(p.id)).toBe("EXPIRED");
  });

  it("an opened but undecided page is a PENDING answer from the gateway (matched)", async () => {
    const p = await checkout();
    await request(f.app.getHttpServer()).get(gatewayPath(p.url)).expect(200);
    await f.repo.pool.query(
      "UPDATE payments SET created_at=now()-interval '1 hour',last_reconciled_at=NULL WHERE id=$1",
      [p.id],
    );
    expect(await reconcile()).toMatchObject({ scanned: 1, matched: 1, mismatched: 0 });
  });

  it("is deterministic: every scenario yields the same final state on every run", async () => {
    const final: Record<string, string> = {};
    for (const scenario of SCENARIO_NAMES) {
      const p = await checkout();
      await pick(p, scenario);
      final[scenario] = await state(p.id);
    }
    expect(final).toEqual({
      SUCCESS: "SUCCEEDED",
      INSUFFICIENT_FUNDS: "FAILED",
      USER_CANCELLED: "FAILED",
      SUCCESS_DUPLICATE_IPN: "SUCCEEDED",
      SUCCESS_IPN_DELAYED: "PENDING",
      SUCCESS_IPN_LOST: "PENDING",
      AMOUNT_MISMATCH: "PENDING",
      REVERSAL: "PENDING",
    });
  });

  describe("refunds through the gateway merchant API (signed querydr/refund)", () => {
    const refundInbox = () =>
      new InboxProcessor({
        db: f.repo.db,
        consumerName: "test-refunds",
        handler: refundHandler,
        maxAttempts: 1,
        deadLetter: async () => {
          throw new Error("Unexpected refund DLQ");
        },
      });
    async function paidThenCancelled() {
      const p = await checkout();
      await pick(p, "SUCCESS");
      await refundInbox().process(
        f.record(
          newMessage("OrderCancelled", {
            order_id: p.order,
            event_id: p.event,
            reason: "LATE_PAYMENT",
          }),
        ),
      );
      const [r] = (
        await f.repo.pool.query<{ id: string }>("SELECT id FROM refunds WHERE payment_id=$1", [
          p.id,
        ])
      ).rows;
      return { ...p, refundId: r.id };
    }
    const refund = async (id: string) =>
      (
        await f.repo.pool.query(
          "SELECT status,attempts,last_error,provider_refund_id FROM refunds WHERE id=$1",
          [id],
        )
      ).rows[0];
    const makeDue = (id: string) =>
      f.repo.pool.query("UPDATE refunds SET next_attempt_at=now() WHERE id=$1", [id]);

    it("refunds in full and records it in the gateway book", async () => {
      const p = await paidThenCancelled();
      await f.app.get(RefundWorker).tick();
      expect(await refund(p.refundId)).toMatchObject({ status: "SUCCEEDED" });
      const txn = (await core.findByPayment(p.id))!;
      const books = await core.refunds(txn.txn_ref);
      expect(books).toHaveLength(1);
      expect(books[0]).toMatchObject({
        request_id: p.refundId.replace(/-/g, ""),
        amount_vnd: "100000",
      });
      expect((await refund(p.refundId)).provider_refund_id).toBe(books[0].refund_txn_no);
    });

    it("LOST_RESPONSE: the gateway refunded but the answer was lost; the next attempt reconciles to SUCCEEDED without a second refund", async () => {
      await core.updateSettings({ refund_outcome: "LOST_RESPONSE" });
      const p = await paidThenCancelled();
      const worker = f.app.get(RefundWorker);
      await worker.tick();
      expect(await refund(p.refundId)).toMatchObject({ status: "PENDING" });
      await makeDue(p.refundId);
      await worker.tick();
      expect(await refund(p.refundId)).toMatchObject({ status: "SUCCEEDED" });
      const txn = (await core.findByPayment(p.id))!;
      expect(await core.refunds(txn.txn_ref)).toHaveLength(1);
      expect(await events(p.id, "RefundCompleted")).toHaveLength(1);
    });

    it("REJECTED: the gateway did not refund; the refund ends in NEEDS_MANUAL (never resent blindly)", async () => {
      await core.updateSettings({ refund_outcome: "REJECTED" });
      const p = await paidThenCancelled();
      const worker = f.app.get(RefundWorker);
      await worker.tick();
      await makeDue(p.refundId);
      await worker.tick();
      expect(await refund(p.refundId)).toMatchObject({ status: "NEEDS_MANUAL" });
      const txn = (await core.findByPayment(p.id))!;
      expect(await core.refunds(txn.txn_ref)).toHaveLength(0);
    });

    it("the gateway refuses a second refund for the same transaction and a wrong amount", async () => {
      const p = await paidThenCancelled();
      await f.app.get(RefundWorker).tick();
      const txn = (await core.findByPayment(p.id))!;
      const base = {
        vnp_RequestId: randomUUID().replace(/-/g, ""),
        vnp_Version: "2.1.0",
        vnp_Command: "refund",
        vnp_TmnCode: "MOCKTMN1",
        vnp_TransactionType: "02",
        vnp_TxnRef: txn.txn_ref,
        vnp_Amount: "10000000",
        vnp_TransactionNo: txn.transaction_no!,
        vnp_TransactionDate: txn.create_date,
        vnp_CreateBy: "tester",
        vnp_CreateDate: "20261211100000",
        vnp_IpAddr: "127.0.0.1",
        vnp_OrderInfo: "again",
      };
      const { pipeSignature, REFUND_REQUEST_FIELDS } =
        await import("../../src/modules/payments/vnpay-adapter");
      const sign = (b: Record<string, string>) => ({
        ...b,
        vnp_SecureHash: pipeSignature(f.env.MOCK_GATEWAY_HASH_SECRET, b, REFUND_REQUEST_FIELDS),
      });
      expect((await core.merchantApi(sign(base))).vnp_ResponseCode).toBe("02");
      expect((await core.merchantApi({ ...sign(base), vnp_Amount: "1" })).vnp_ResponseCode).toBe(
        "97",
      );
      expect(
        (await core.merchantApi(sign({ ...base, vnp_RequestId: "x1", vnp_Amount: "5000000" })))
          .vnp_ResponseCode,
      ).toBe("93");
    });
  });

  describe("access control and wiring", () => {
    const get = (path: string, token?: string) => {
      const req = request(f.app.getHttpServer()).get(path);
      return token ? req.set("Authorization", `Bearer ${token}`) : req;
    };
    it("demo tools need a platform-wide ADMIN", async () => {
      await get("/v1/demo/payments").expect(401);
      await get("/v1/demo/payments", await f.token(randomUUID(), ["USER"])).expect(403);
      await get("/v1/demo/payments", await f.token(randomUUID(), ["ADMIN"], randomUUID())).expect(
        403,
      );
      const ok = await get("/v1/demo/payments", await f.token(randomUUID(), ["ADMIN"]));
      expect(ok.status).toBe(200);
    });
    it("demo API drives the same path as the page and reports the gateway's books", async () => {
      const p = await checkout();
      const admin = await f.token(randomUUID(), ["ADMIN"]);
      await request(f.app.getHttpServer())
        .post(`/v1/demo/payments/${p.id}/decide`)
        .set("Authorization", `Bearer ${admin}`)
        .send({ scenario: "SUCCESS_DUPLICATE_IPN" })
        .expect(200);
      const view = await get(`/v1/demo/payments?order_id=${p.order}`, admin);
      expect(view.body.items).toHaveLength(1);
      expect(view.body.items[0].payment.status).toBe("SUCCEEDED");
      expect(
        view.body.items[0].gateway.ipn_log.map((r: { rsp_code: string }) => r.rsp_code),
      ).toEqual(["00", "02"]);
      await request(f.app.getHttpServer())
        .post(`/v1/demo/payments/${p.id}/decide`)
        .set("Authorization", `Bearer ${admin}`)
        .send({ scenario: "NOPE" })
        .expect(400);
    });
    it("age() only shifts PENDING mock payments", async () => {
      const p = await checkout();
      const admin = await f.token(randomUUID(), ["ADMIN"]);
      await request(f.app.getHttpServer())
        .post(`/v1/demo/payments/${p.id}/age`)
        .set("Authorization", `Bearer ${admin}`)
        .send({ minutes: 30 })
        .expect(200);
      await pick(p, "SUCCESS");
      await request(f.app.getHttpServer())
        .post(`/v1/demo/payments/${p.id}/age`)
        .set("Authorization", `Bearer ${admin}`)
        .send({})
        .expect(409);
    });
    it("settlement report totals paid, refunded and fee from the gateway book", async () => {
      const admin = await f.token(randomUUID(), ["ADMIN"]);
      const from = new Date(Date.now() - 3600_000).toISOString();
      const res = await get(
        `/v1/demo/settlement-report?from=${encodeURIComponent(from)}&to=${encodeURIComponent(new Date(Date.now() + 60_000).toISOString())}`,
        admin,
      );
      expect(res.status).toBe(200);
      const gross = BigInt(res.body.gross_vnd);
      expect(BigInt(res.body.fee_vnd)).toBe((gross * 110n + 5000n) / 10000n);
      expect(BigInt(res.body.net_vnd)).toBe(
        gross - BigInt(res.body.refunded_vnd) - BigInt(res.body.fee_vnd),
      );
      expect(res.body.payment_count).toBeGreaterThan(0);
    });
    it("reports the mode without secrets", async () => {
      const res = await get("/v1/gateway-info");
      expect(res.body).toEqual({ mode: "mock", mock_flow: "interactive", demo_tools: true });
    });
  });
});

describe("mock gateway is unreachable when the real gateway is selected", () => {
  let f: Fixture;
  beforeAll(async () => {
    f = await fixture({
      PAYMENT_GATEWAY_MODE: "vnpay",
      MOCK_PAYMENT_ENABLED: "false",
      DEMO_TOOLS_ENABLED: "false",
      VNPAY_ENABLED: "true",
      VNPAY_TMN_CODE: "REAL0001",
      VNPAY_HASH_SECRET: "a-real-looking-secret",
    });
  });
  afterAll(async () => {
    await f?.close();
  });
  it("hides the mock page, the decision endpoint and the demo tools (404)", async () => {
    await request(f.app.getHttpServer()).get("/v1/mock-gateway/paymentv2/vpcpay.html").expect(404);
    await request(f.app.getHttpServer())
      .post("/v1/mock-gateway/paymentv2/decide")
      .type("form")
      .send({ txn_ref: "x", scenario: "SUCCESS", token: "y" })
      .expect(404);
    const admin = await f.token(randomUUID(), ["ADMIN"]);
    await request(f.app.getHttpServer())
      .get("/v1/demo/payments")
      .set("Authorization", `Bearer ${admin}`)
      .expect(404);
    const info = await request(f.app.getHttpServer()).get("/v1/gateway-info").expect(200);
    expect(info.body).toEqual({ mode: "vnpay", mock_flow: null, demo_tools: false });
  });
  it("refuses the MOCK provider and rejects a callback signed with the mock gateway key", async () => {
    const s = await f.seed();
    expect((await f.post(s.user, s.order, randomUUID(), "MOCK")).status).toBe(503);
    const core = new MockGatewayCore(f.repo, {
      ...f.env,
      MOCK_GATEWAY_HASH_SECRET: "mock-gateway-local-hash-secret-do-not-use-in-production",
    });
    const params = {
      vnp_TmnCode: "MOCKTMN1",
      vnp_Amount: "10000000",
      vnp_BankCode: "NCB",
      vnp_OrderInfo: "x",
      vnp_PayDate: "20261211100000",
      vnp_ResponseCode: "00",
      vnp_TransactionNo: "14000001",
      vnp_TransactionStatus: "00",
      vnp_TxnRef: "a".repeat(32),
    };
    const forged = { ...params, vnp_SecureHash: core.signer.sign(params) };
    const res = await request(f.app.getHttpServer())
      .get("/v1/payments/vnpay/ipn")
      .query(forged)
      .expect(200);
    expect(res.body.RspCode).toBe("97");
  });
});
