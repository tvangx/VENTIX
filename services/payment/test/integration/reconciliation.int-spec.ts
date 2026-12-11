import { randomUUID } from "node:crypto";
import request from "supertest";
import { fixture, Fixture } from "../support/payment";
import { MetricsService } from "../../src/metrics/metrics";
import { ReconciliationService } from "../../src/modules/reconciliation/reconciliation.service";
import { GatewayPaymentState } from "../../src/modules/payments/payment-adapter";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
describe("payment gateway reconciliation", () => {
  let f: Fixture;
  let recon: ReconciliationService;
  beforeAll(async () => {
    f = await fixture({
      PAYMENT_RECONCILIATION_PENDING_AFTER_SEC: 300,
      PAYMENT_RECONCILIATION_RECHECK_SEC: 0,
      PAYMENT_RECONCILIATION_RATE_PER_SEC: 100,
      PAYMENT_RECONCILIATION_MANUAL_COOLDOWN_SEC: 0,
      MOCK_OUTCOME: "SUCCESS",
      MOCK_DUPLICATE_IPN: "false",
    });
    recon = f.app.get(ReconciliationService);
  });
  afterAll(async () => {
    await f?.close();
  });
  afterEach(() => jest.restoreAllMocks());
  // Cô lập từng test: payment PENDING còn lại của test trước thành "quá mới" nên không bị quét.
  beforeEach(async () => {
    await f.repo.pool.query(
      "UPDATE payments SET created_at=now(),last_reconciled_at=NULL WHERE status='PENDING'",
    );
  });

  const age = (id: string, seconds = 3600) =>
    f.repo.pool.query(
      "UPDATE payments SET created_at=now()-($2::int*interval '1 second'),last_reconciled_at=NULL WHERE id=$1",
      [id, seconds],
    );
  async function pendingPayment(provider: "MOCK" | "VNPAY" = "MOCK") {
    const s = await f.seed();
    expect((await f.post(s.user, s.order, randomUUID(), provider)).status).toBe(201);
    const row = await f.row(s.order);
    expect(row.status).toBe("PENDING");
    return { ...s, id: row.id as string };
  }
  const state = (id: string) =>
    f.repo.pool
      .query<{ status: string }>("SELECT status FROM payments WHERE id=$1", [id])
      .then((r) => r.rows[0].status);
  const events = (id: string, type: string) =>
    f.repo.pool
      .query(
        "SELECT 1 FROM outbox_events WHERE event_type=$1 AND payload->'data'->>'payment_id'=$2",
        [type, id],
      )
      .then((r) => r.rowCount);
  const discrepancies = (id: string) =>
    f.repo.pool
      .query("SELECT * FROM payment_reconciliation_discrepancies WHERE payment_id=$1", [id])
      .then((r) => r.rows);
  const stub = (answer: GatewayPaymentState | (() => Promise<GatewayPaymentState>)) =>
    jest
      .spyOn(f.service.vnpay, "queryPayment")
      .mockImplementation(async () => (typeof answer === "function" ? answer() : answer));
  const paid = (amountVnd: number): GatewayPaymentState => ({
    status: "PAID",
    amountVnd,
    providerTxnId: "14000001",
    paidAt: new Date(),
    reason: "00/00",
  });

  it("applies a gateway success through the IPN path once, records the run and the discrepancy", async () => {
    const p = await pendingPayment("MOCK");
    await age(p.id);
    const run = await recon.runOnce("SCHEDULED", "t-1");
    expect(run).toMatchObject({ scanned: 1, matched: 0, mismatched: 1, applied: 1, errored: 0 });
    expect(await state(p.id)).toBe("SUCCEEDED");
    expect(await events(p.id, "PaymentSucceeded")).toBe(1);
    const [d] = await discrepancies(p.id);
    expect(d).toMatchObject({
      kind: "STATUS_MISMATCH",
      resolution: "APPLIED",
      local_status: "PENDING",
      gateway_status: "SUCCEEDED",
      run_id: run!.id,
    });
    const stored = await f.repo.pool.query("SELECT * FROM reconciliation_runs WHERE id=$1", [
      run!.id,
    ]);
    expect(stored.rows[0]).toMatchObject({
      status: "COMPLETED",
      scanned: 1,
      applied: 1,
      trigger: "SCHEDULED",
    });
    // Mock worker đến sau (hoặc IPN trùng) không phát thêm event.
    await f.worker.tick();
    expect(await events(p.id, "PaymentSucceeded")).toBe(1);
    expect((await recon.runOnce("SCHEDULED", "t-2"))?.scanned).toBe(0);
  });

  it("skips payments younger than the threshold and non-PENDING ones", async () => {
    const young = await pendingPayment("MOCK");
    await age(young.id, 10);
    const spy = stub({ status: "PENDING" });
    const run = await recon.runOnce("SCHEDULED", "t-3");
    expect(run?.scanned).toBe(0);
    expect(spy).not.toHaveBeenCalled();
  });

  it("matches a gateway-pending payment and does not change it", async () => {
    const p = await pendingPayment("VNPAY");
    await age(p.id);
    stub({ status: "PENDING" });
    const run = await recon.runOnce("SCHEDULED", "t-4");
    expect(run).toMatchObject({ scanned: 1, matched: 1, mismatched: 0 });
    expect(await state(p.id)).toBe("PENDING");
    expect(await discrepancies(p.id)).toEqual([]);
  });

  it("flags an amount mismatch without applying it, and dedupes repeated detections", async () => {
    const p = await pendingPayment("VNPAY");
    await age(p.id);
    stub(paid(99999));
    const first = await recon.runOnce("SCHEDULED", "t-5");
    expect(first).toMatchObject({ mismatched: 1, applied: 0 });
    expect(await state(p.id)).toBe("PENDING");
    expect(await events(p.id, "PaymentSucceeded")).toBe(0);
    await age(p.id);
    await recon.runOnce("SCHEDULED", "t-6");
    const rows = await discrepancies(p.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: "AMOUNT_MISMATCH",
      resolution: "OPEN",
      seen_count: 2,
      run_id: first!.id,
      local_amount_vnd: "100000",
      gateway_amount_vnd: "99999",
    });
  });

  it("applies a gateway failure and keeps FAILED terminal", async () => {
    const p = await pendingPayment("VNPAY");
    await age(p.id);
    stub({
      status: "FAILED",
      amountVnd: 100000,
      providerTxnId: "0",
      paidAt: new Date(),
      reason: "00/02",
    });
    expect(await recon.runOnce("SCHEDULED", "t-7")).toMatchObject({ applied: 1 });
    expect(await state(p.id)).toBe("FAILED");
    expect(await events(p.id, "PaymentFailed")).toBe(1);
  });

  it("NOT_FOUND: matched while the payment window is open, discrepancy once expired", async () => {
    const open = await pendingPayment("VNPAY");
    await age(open.id);
    const gone = await pendingPayment("VNPAY");
    await age(gone.id);
    await f.repo.pool.query("UPDATE payments SET expires_at=now()-interval '1 hour' WHERE id=$1", [
      gone.id,
    ]);
    stub({ status: "NOT_FOUND" });
    const run = await recon.runOnce("SCHEDULED", "t-8");
    expect(run).toMatchObject({ scanned: 2, matched: 1, mismatched: 1 });
    expect(await discrepancies(open.id)).toEqual([]);
    expect((await discrepancies(gone.id))[0]).toMatchObject({
      kind: "NOT_FOUND_AT_GATEWAY",
      resolution: "OPEN",
    });
    expect(await state(gone.id)).toBe("PENDING");
  });

  it("counts unusable gateway answers and thrown errors as errors, never changing state", async () => {
    const a = await pendingPayment("VNPAY");
    const b = await pendingPayment("VNPAY");
    await age(a.id);
    await age(b.id);
    let n = 0;
    stub(async () => {
      if (n++ === 0) throw new Error("network");
      return { status: "UNKNOWN", code: "VNPAY_UNVERIFIED_QUERY" };
    });
    const run = await recon.runOnce("SCHEDULED", "t-9");
    expect(run).toMatchObject({ scanned: 2, errored: 2, mismatched: 0 });
    expect(await state(a.id)).toBe("PENDING");
    expect(await state(b.id)).toBe("PENDING");
  });

  it("records gateway ATTENTION (reversed/fraud suspect) as an open discrepancy", async () => {
    const p = await pendingPayment("VNPAY");
    await age(p.id);
    stub({ status: "ATTENTION", code: "VNPAY_04" });
    await recon.runOnce("SCHEDULED", "t-10");
    expect((await discrepancies(p.id))[0]).toMatchObject({
      kind: "GATEWAY_ATTENTION",
      resolution: "OPEN",
    });
    expect(await state(p.id)).toBe("PENDING");
  });

  it("only one instance runs at a time (advisory lock) and releases the lock afterwards", async () => {
    const p = await pendingPayment("VNPAY");
    await age(p.id);
    stub(async () => {
      await sleep(300);
      return { status: "PENDING" };
    });
    const [a, b] = await Promise.all([
      recon.runOnce("SCHEDULED", "t-11"),
      recon.runOnce("SCHEDULED", "t-12"),
    ]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
    await age(p.id);
    expect(await recon.runOnce("SCHEDULED", "t-13")).toBeDefined();
  });

  it("aborts stale RUNNING rows left by a dead instance", async () => {
    await f.repo.pool.query(
      "INSERT INTO reconciliation_runs(id,run_at,matched,mismatched,details,status) VALUES($1,now()-interval '2 hour',0,0,'{}','RUNNING')",
      ["00000000-0000-7000-8000-000000000001"],
    );
    await recon.runOnce("SCHEDULED", "t-14");
    const r = await f.repo.pool.query("SELECT status FROM reconciliation_runs WHERE id=$1", [
      "00000000-0000-7000-8000-000000000001",
    ]);
    expect(r.rows[0].status).toBe("ABORTED");
  });

  it("exposes Prometheus metrics for the job", async () => {
    const text = await f.app.get(MetricsService).registry.metrics();
    expect(text).toContain("payment_reconciliation_runs_total");
    expect(text).toContain("payment_reconciliation_payments_total");
    expect(text).toContain("payment_reconciliation_last_run_timestamp_seconds");
  });

  describe("admin API", () => {
    const admin = randomUUID();
    const get = async (path: string, who: string = admin, roles = ["ADMIN"], org?: string) =>
      request(f.app.getHttpServer())
        .get(`/v1/admin/payment-reconciliation${path}`)
        .set("Authorization", `Bearer ${await f.token(who, roles, org)}`);
    const post = async (key?: string, who: string = admin, roles = ["ADMIN"]) => {
      const req = request(f.app.getHttpServer())
        .post("/v1/admin/payment-reconciliation/run")
        .set("Authorization", `Bearer ${await f.token(who, roles)}`);
      if (key !== undefined) req.set("Idempotency-Key", key);
      return req.send();
    };
    const ok = async (res: Promise<request.Response>, status: number) => {
      const r = await res;
      expect({ status: r.status, body: r.body }).toMatchObject({ status });
      return r;
    };
    const settle = async (id: string) => {
      for (let i = 0; i < 100; i++) {
        const row = await f.repo.pool.query("SELECT status FROM reconciliation_runs WHERE id=$1", [
          id,
        ]);
        if (row.rows[0].status !== "RUNNING") return row.rows[0].status as string;
        await sleep(50);
      }
      throw new Error("run did not settle");
    };

    it("requires a platform-wide ADMIN on every endpoint", async () => {
      const runId = randomUUID();
      for (const path of ["/runs", `/runs/${runId}/discrepancies`]) {
        await request(f.app.getHttpServer())
          .get(`/v1/admin/payment-reconciliation${path}`)
          .expect(401);
        expect((await get(path, randomUUID(), ["USER"])).status).toBe(403);
        expect((await get(path, admin, ["ADMIN"], randomUUID())).status).toBe(403);
      }
      await request(f.app.getHttpServer()).post("/v1/admin/payment-reconciliation/run").expect(401);
      expect((await post(randomUUID(), randomUUID(), ["USER"])).status).toBe(403);
    });

    it("lists runs newest first with cursor pagination and snake_case fields", async () => {
      const page1 = await ok(get("/runs?limit=2"), 200);
      expect(page1.body.items).toHaveLength(2);
      const [a, b] = page1.body.items;
      expect(a.id > b.id).toBe(true);
      expect(a).toMatchObject({ status: expect.any(String), scanned: expect.any(Number) });
      expect(page1.body.next_cursor).toBe(b.id);
      const page2 = await ok(get(`/runs?limit=2&cursor=${page1.body.next_cursor}`), 200);
      expect(page2.body.items.every((r: { id: string }) => r.id < b.id)).toBe(true);
      await ok(get("/runs?limit=0"), 400);
      await ok(get("/runs?limit=101"), 400);
      await ok(get("/runs?cursor=not-a-uuid"), 400);
    });

    it("lists discrepancies of a run with string VND amounts; 404 for unknown run, 400 for bad id", async () => {
      const p = await pendingPayment("VNPAY");
      await age(p.id);
      stub(paid(5000));
      const run = await recon.runOnce("SCHEDULED", "t-20");
      const res = await ok(get(`/runs/${run!.id}/discrepancies`), 200);
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0]).toMatchObject({
        payment_id: p.id,
        order_id: p.order,
        resale_order_id: null,
        kind: "AMOUNT_MISMATCH",
        local_amount_vnd: "100000",
        gateway_amount_vnd: "5000",
      });
      expect(res.body.next_cursor).toBeNull();
      expect((await get(`/runs/${randomUUID()}/discrepancies`)).status).toBe(404);
      expect((await get("/runs/nope/discrepancies")).status).toBe(400);
    });

    it("manual trigger: needs Idempotency-Key, is async, replays by key, rejects key reuse by another admin", async () => {
      expect((await post()).status).toBe(400);
      const key = randomUUID();
      const first = await post(key);
      expect(first.status).toBe(202);
      expect(first.body).toMatchObject({ status: "RUNNING" });
      expect(await settle(first.body.id)).toBe("COMPLETED");
      const replay = await post(key);
      expect(replay.status).toBe(202);
      expect(replay.body).toEqual(first.body);
      expect((await post(key, randomUUID())).status).toBe(422);
      const stored = await f.repo.pool.query(
        "SELECT trigger,requested_by FROM reconciliation_runs WHERE id=$1",
        [first.body.id],
      );
      expect(stored.rows[0]).toEqual({ trigger: "MANUAL", requested_by: admin });
      const audit = await f.repo.pool.query(
        "SELECT 1 FROM outbox_events WHERE event_type='AuditRecorded' AND payload->'data'->>'resource_id'=$1",
        [first.body.id],
      );
      expect(audit.rowCount).toBe(1);
    });

    it("manual trigger: 409 while a run is in progress, 429 within the cooldown", async () => {
      const p = await pendingPayment("VNPAY");
      await age(p.id);
      stub(async () => {
        await sleep(400);
        return { status: "PENDING" };
      });
      const running = await post(randomUUID());
      expect(running.status).toBe(202);
      const conflict = await post(randomUUID());
      expect(conflict.status).toBe(409);
      expect(conflict.body.code ?? conflict.body.type).toMatch(/RECONCILIATION_RUNNING/);
      await settle(running.body.id);
      f.env.PAYMENT_RECONCILIATION_MANUAL_COOLDOWN_SEC = 60;
      try {
        const limited = await post(randomUUID());
        expect(limited.status).toBe(429);
        expect(limited.body.retry_after_seconds).toBeGreaterThan(0);
      } finally {
        f.env.PAYMENT_RECONCILIATION_MANUAL_COOLDOWN_SEC = 0;
      }
    });
  });
});
