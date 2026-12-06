import { randomBytes, randomUUID } from "node:crypto";
import request from "supertest";
import { newMessage } from "@ticketing/event-contracts";
import { fixture } from "../support/finance";

type Fixture = Awaited<ReturnType<typeof fixture>>;

const subject = (token: string): string =>
  JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()).sub;

describe("S-501 payout cho người bán resale: ghi nhận, duyệt, chuyển khoản thủ công (PostgreSQL thật)", () => {
  let f: Fixture;
  beforeAll(async () => {
    f = await fixture(true, {
      RESALE_PLATFORM_FEE_RATE: "0.05",
      FINANCE_BANK_ENCRYPTION_KEYS: JSON.stringify({ k1: randomBytes(32).toString("base64") }),
      FINANCE_BANK_ACTIVE_KEY_ID: "k1",
    });
  });
  afterAll(async () => {
    await f?.close();
  });
  const server = () => f.app.getHttpServer();

  const released = (
    overrides: Record<string, unknown> = {},
    tenant: string | undefined = randomUUID(),
  ) =>
    newMessage(
      "ResaleEscrowReleased",
      {
        escrow_id: randomUUID(),
        resale_order_id: randomUUID(),
        listing_id: randomUUID(),
        payment_id: randomUUID(),
        seller_id: randomUUID(),
        amount_vnd: 120000,
        reason: "EVENT_ENDED" as const,
        ...overrides,
      },
      { tenant_id: tenant, trace_id: "s501-release-trace" },
    );
  const payoutOf = async (escrowId: string) =>
    (await f.repo.pool.query("SELECT * FROM resale_payouts WHERE escrow_id=$1", [escrowId]))
      .rows[0];
  const balance = async (account: string) => {
    const row = (
      await f.repo.pool.query(
        "SELECT COALESCE(sum(debit_vnd),0)::bigint AS d, COALESCE(sum(credit_vnd),0)::bigint AS c FROM ledger_entries WHERE account=$1",
        [account],
      )
    ).rows[0];
    return { debit: BigInt(row.d), credit: BigInt(row.c) };
  };
  const saveAccount = (token: string, accountNumber = "0123456789") =>
    request(server()).put("/v1/me/payout-account").set("Authorization", `Bearer ${token}`).send({
      bank_code: "VCB",
      bank_name: "Vietcombank",
      account_holder_name: "NGUYEN VAN A",
      account_number: accountNumber,
    });
  const post = (path: string, token: string, key: string | undefined, body: object = {}) => {
    const req = request(server()).post(path).set("Authorization", `Bearer ${token}`);
    return (key ? req.set("Idempotency-Key", key) : req).send(body);
  };
  /** Cấp tiền mặt cho quỹ sàn qua đối soát từ cổng thanh toán để pay() qua được kiểm tra PLATFORM_CASH. */
  const fundCash = async (admin: string, amount: number) => {
    await request(server())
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
    await post("/v1/admin/finance/settlements", admin, `fund-${randomUUID()}`, {
      provider: "VNPAY",
      amount_vnd: String(amount),
      bank_reference: `VNP-${randomUUID().slice(0, 12)}`,
      period_end: "2026-10-03T00:00:00.000Z",
    }).expect(201);
  };

  it("accrues once per escrow with a 5% fee rounded half-up and balanced ledger entries", async () => {
    const message = released({ amount_vnd: 100003 });
    expect(await f.deliver(message)).toBe("processed");
    expect(await f.deliver(message)).toBe("duplicate");
    expect(await f.deliver({ ...message, message_id: randomUUID() })).toBe("processed");
    const payout = await payoutOf(message.data.escrow_id);
    expect(payout).toMatchObject({
      status: "PENDING_APPROVAL",
      gross_amount_vnd: "100003",
      platform_fee_vnd: "5000",
      payout_amount_vnd: "95003",
      reason: "EVENT_ENDED",
    });
    expect(Number(payout.platform_fee_rate)).toBe(0.05);
    const entries = (
      await f.repo.pool.query(
        "SELECT e.account,e.debit_vnd::text,e.credit_vnd::text FROM ledger_entries e JOIN ledger_transactions t ON t.id=e.txn_id WHERE t.order_id=$1 AND t.kind='RESALE_ACCRUAL' ORDER BY e.account",
        [payout.id],
      )
    ).rows;
    expect(entries).toEqual([
      { account: "PLATFORM_FEE_REVENUE", debit_vnd: "0", credit_vnd: "5000" },
      { account: "PROVIDER_RECEIVABLE", debit_vnd: "100003", credit_vnd: "0" },
      { account: "SELLER_PAYABLE", debit_vnd: "0", credit_vnd: "95003" },
    ]);
    // Cùng đơn nhưng escrow/số tiền khác là dữ liệu mâu thuẫn: vào DLQ, không ghi thêm.
    const conflicting = released({
      resale_order_id: message.data.resale_order_id,
      escrow_id: randomUUID(),
    });
    expect(await f.inbox.process(f.record(conflicting))).toBe("dead-lettered");
    expect(
      (
        await f.repo.pool.query("SELECT 1 FROM resale_payouts WHERE resale_order_id=$1", [
          message.data.resale_order_id,
        ])
      ).rowCount,
    ).toBe(1);
    const all = (
      await f.repo.pool.query(
        "SELECT COALESCE(sum(debit_vnd),0)::text d,COALESCE(sum(credit_vnd),0)::text c FROM ledger_entries",
      )
    ).rows[0];
    expect(all.d).toBe(all.c);
  });

  it("stores the seller's account encrypted and only ever returns it masked", async () => {
    const seller = await f.token(["USER"]);
    await request(server()).put("/v1/me/payout-account").send({}).expect(401);
    await saveAccount(seller, "12").expect(400);
    const saved = await saveAccount(seller, "0123 456-789").expect(200);
    expect(saved.body).toMatchObject({
      bank_code: "VCB",
      account_number_masked: "******6789",
      version: 1,
    });
    expect(JSON.stringify(saved.body)).not.toContain("0123456789");
    expect((await saveAccount(seller, "9988776655").expect(200)).body.version).toBe(2);
    const mine = await request(server())
      .get("/v1/me/payout-account")
      .set("Authorization", `Bearer ${seller}`)
      .expect(200);
    expect(mine.body.account_number_masked).toBe("******6655");
    await request(server())
      .get("/v1/me/payout-account")
      .set("Authorization", `Bearer ${await f.token(["USER"])}`)
      .expect(404);
    const stored = (
      await f.repo.pool.query(
        "SELECT account_number_enc FROM seller_payout_accounts WHERE user_id=$1",
        [subject(seller)],
      )
    ).rows[0].account_number_enc as Buffer;
    expect(stored.toString("latin1")).not.toContain("9988776655");
    const audits = (
      await f.repo.pool.query(
        "SELECT payload FROM outbox_events WHERE event_type='AuditRecorded' AND payload->'data'->>'action'='SELLER_PAYOUT_ACCOUNT_UPSERTED'",
      )
    ).rows;
    expect(JSON.stringify(audits)).not.toContain("9988776655");
  });

  it("approval needs an ADMIN, an Idempotency-Key and the seller's account; the bank snapshot survives later account edits", async () => {
    const seller = await f.token(["USER"]);
    const admin = await f.token(["ADMIN"]);
    const message = released({ seller_id: subject(seller) });
    await f.deliver(message);
    const payout = await payoutOf(message.data.escrow_id);
    const approve = (token: string, key?: string) =>
      post(`/v1/admin/resale-payouts/${payout.id}/approve`, token, key);

    await approve(seller, "k").expect(403);
    await approve(await f.token(["ADMIN"], randomUUID()), "k").expect(403);
    await approve(admin).expect(400);
    expect((await approve(admin, "no-account").expect(409)).body.code).toBe(
      "SELLER_ACCOUNT_REQUIRED",
    );
    await request(server())
      .get(`/v1/admin/resale-payouts/${payout.id}/bank-details`)
      .set("Authorization", `Bearer ${admin}`)
      .expect(409);

    await saveAccount(seller, "1112223334").expect(200);
    const key = `approve-${randomUUID()}`;
    const approved = await approve(admin, key).expect(201);
    expect(approved.body).toMatchObject({
      status: "APPROVED",
      payout_amount_vnd: "114000",
      bank: { bank_code: "VCB", account_number_last4: "3334" },
    });
    expect(JSON.stringify(approved.body)).not.toContain("1112223334");
    expect((await approve(admin, key).expect(201)).body.version).toBe(approved.body.version);
    expect((await approve(admin, "another").expect(409)).body.code).toBe("INVALID_PAYOUT_STATE");

    await saveAccount(seller, "5556667778").expect(200);
    const details = await request(server())
      .get(`/v1/admin/resale-payouts/${payout.id}/bank-details`)
      .set("Authorization", `Bearer ${admin}`)
      .expect(200);
    expect(details.body).toMatchObject({
      account_number: "1112223334",
      payout_amount_vnd: "114000",
      account_holder_name: "NGUYEN VAN A",
    });
    expect(details.body.transfer_note).toMatch(/^VENTIX-RESALE-[0-9A-F]{8}$/);
    expect(
      (
        await f.repo.pool.query(
          "SELECT 1 FROM outbox_events WHERE event_type='AuditRecorded' AND payload->'data'->>'action'='RESALE_PAYOUT_BANK_DETAILS_VIEWED' AND message_key=$1",
          [payout.id],
        )
      ).rowCount,
    ).toBe(1);
    const detail = await request(server())
      .get(`/v1/admin/resale-payouts/${payout.id}`)
      .set("Authorization", `Bearer ${admin}`)
      .expect(200);
    expect(JSON.stringify(detail.body)).not.toContain("1112223334");
  });

  it("pay records the manual transfer once, needs platform cash, rejects reused references and settles the ledger", async () => {
    const admin = await f.token(["ADMIN"]);
    const seller = await f.token(["USER"]);
    await saveAccount(seller, "4445556667").expect(200);
    const first = released({ seller_id: subject(seller), amount_vnd: 200000 });
    const second = released({ seller_id: subject(seller), amount_vnd: 80000 });
    await f.deliver(first);
    await f.deliver(second);
    const p1 = await payoutOf(first.data.escrow_id);
    const p2 = await payoutOf(second.data.escrow_id);
    await post(`/v1/admin/resale-payouts/${p1.id}/approve`, admin, `a-${p1.id}`).expect(201);
    await post(`/v1/admin/resale-payouts/${p2.id}/approve`, admin, `a-${p2.id}`).expect(201);
    const pay = (id: string, key: string | undefined, reference = "FT26340000001") =>
      post(`/v1/admin/resale-payouts/${id}/pay`, admin, key, {
        bank_reference: reference,
        note: "ck tay",
      });

    await post(`/v1/admin/resale-payouts/${p1.id}/pay`, seller, "x", {
      bank_reference: "FT26340000001",
    }).expect(403);
    await pay(p1.id, undefined).expect(400);
    await post(`/v1/admin/resale-payouts/${p1.id}/pay`, admin, "bad", {
      bank_reference: "x",
    }).expect(400);
    // Quỹ sàn chưa có tiền mặt.
    expect((await pay(p1.id, "no-cash").expect(409)).body.code).toBe("INSUFFICIENT_PLATFORM_CASH");
    await fundCash(admin, 280000);
    const cashBefore = await balance("PLATFORM_CASH");
    const payableBefore = await balance("SELLER_PAYABLE");

    const key = `pay-${randomUUID()}`;
    const paid = await pay(p1.id, key).expect(201);
    expect(paid.body).toMatchObject({
      status: "PAID",
      bank_reference: "FT26340000001",
      payout_amount_vnd: "190000",
      note: "ck tay",
    });
    expect((await pay(p1.id, key).expect(201)).body.paid_at).toBe(paid.body.paid_at);
    expect((await pay(p1.id, "again").expect(409)).body.code).toBe("INVALID_PAYOUT_STATE");
    expect((await pay(p2.id, "dup-ref", "FT26340000001").expect(409)).body.code).toBe(
      "DUPLICATE_BANK_REFERENCE",
    );
    const cashAfter = await balance("PLATFORM_CASH");
    expect(cashAfter.credit - cashBefore.credit).toBe(190000n);
    const disbursed = (
      await f.repo.pool.query(
        "SELECT e.account,e.debit_vnd::text,e.credit_vnd::text FROM ledger_entries e JOIN ledger_transactions t ON t.id=e.txn_id WHERE t.order_id=$1 AND t.kind='RESALE_PAYOUT_DISBURSED' ORDER BY e.account",
        [p1.id],
      )
    ).rows;
    expect(disbursed).toEqual([
      { account: "PLATFORM_CASH", debit_vnd: "0", credit_vnd: "190000" },
      { account: "SELLER_PAYABLE", debit_vnd: "190000", credit_vnd: "0" },
    ]);
    const payableAfter = await balance("SELLER_PAYABLE");
    expect(payableAfter.debit - payableBefore.debit).toBe(190000n);
    expect(payableAfter.credit).toBe(payableBefore.credit);

    const mine = await request(server())
      .get("/v1/me/resale-payouts")
      .set("Authorization", `Bearer ${seller}`)
      .expect(200);
    expect(mine.body.items.map((item: { id: string }) => item.id).sort()).toEqual(
      [p1.id, p2.id].sort(),
    );
    const other = await request(server())
      .get("/v1/me/resale-payouts")
      .set("Authorization", `Bearer ${await f.token(["USER"])}`)
      .expect(200);
    expect(other.body.items).toHaveLength(0);
    const filtered = await request(server())
      .get("/v1/admin/resale-payouts")
      .set("Authorization", `Bearer ${admin}`)
      .query({ status: "PAID" })
      .expect(200);
    expect(filtered.body.items.map((item: { id: string }) => item.id)).toContain(p1.id);
    expect(filtered.body.items.every((item: { status: string }) => item.status === "PAID")).toBe(
      true,
    );
    await request(server())
      .get("/v1/admin/resale-payouts")
      .set("Authorization", `Bearer ${admin}`)
      .query({ status: "NOPE" })
      .expect(400);
    const overview = await request(server())
      .get("/v1/admin/finance/overview")
      .set("Authorization", `Bearer ${admin}`)
      .expect(200);
    const payableNow = await balance("SELLER_PAYABLE");
    expect(overview.body.ledger.seller_payable_vnd).toBe(
      (payableNow.credit - payableNow.debit).toString(),
    );
  });

  it("hold pauses approval and payment, remembers where to resume, and pay announces ResalePayoutPaid exactly once", async () => {
    const admin = await f.token(["ADMIN"]);
    const seller = await f.token(["USER"]);
    await saveAccount(seller, "7778889990").expect(200);
    const message = released({ seller_id: subject(seller), amount_vnd: 60000 });
    await f.deliver(message);
    const payout = await payoutOf(message.data.escrow_id);
    const hold = (
      key: string | undefined,
      token = admin,
      body: object = { reason: "Xác minh tài khoản" },
    ) => post(`/v1/admin/resale-payouts/${payout.id}/hold`, token, key, body);
    const resume = (key: string | undefined, token = admin) =>
      post(`/v1/admin/resale-payouts/${payout.id}/resume`, token, key);

    await hold("h0", seller).expect(403);
    await hold(undefined).expect(400);
    await hold("h-empty", admin, { reason: "" }).expect(400);
    await resume("r-early").expect(409);
    // Giữ khi chưa duyệt: không duyệt/chi trả/xem tài khoản được, tiếp tục quay lại PENDING_APPROVAL.
    const held = await hold("h1").expect(201);
    expect(held.body).toMatchObject({
      status: "ON_HOLD",
      hold_reason: "Xác minh tài khoản",
      held_from: "PENDING_APPROVAL",
    });
    expect((await hold("h1").expect(201)).body.version).toBe(held.body.version);
    expect((await hold("h2").expect(409)).body.code).toBe("INVALID_PAYOUT_STATE");
    expect(
      (await post(`/v1/admin/resale-payouts/${payout.id}/approve`, admin, "a-held").expect(409))
        .body.code,
    ).toBe("INVALID_PAYOUT_STATE");
    await request(server())
      .get(`/v1/admin/resale-payouts/${payout.id}/bank-details`)
      .set("Authorization", `Bearer ${admin}`)
      .expect(409);
    const resumed = await resume("r1").expect(201);
    expect(resumed.body).toMatchObject({
      status: "PENDING_APPROVAL",
      hold_reason: null,
      held_from: null,
    });

    await post(`/v1/admin/resale-payouts/${payout.id}/approve`, admin, "a-ok").expect(201);
    // Giữ sau khi duyệt: không chi trả được dù quỹ đủ tiền; tiếp tục quay lại APPROVED.
    await hold("h3").expect(201);
    await fundCash(admin, 60000);
    const pay = (key: string) =>
      post(`/v1/admin/resale-payouts/${payout.id}/pay`, admin, key, {
        bank_reference: "FT26340077777",
      });
    expect((await pay("p-held").expect(409)).body.code).toBe("INVALID_PAYOUT_STATE");
    expect((await resume("r2").expect(201)).body.status).toBe("APPROVED");
    const paid = await pay("p-ok").expect(201);
    expect(paid.body.status).toBe("PAID");
    expect((await pay("p-ok").expect(201)).body.paid_at).toBe(paid.body.paid_at);
    expect((await hold("h4").expect(409)).body.code).toBe("INVALID_PAYOUT_STATE");

    const announced = (
      await f.repo.pool.query(
        "SELECT payload,message_key FROM outbox_events WHERE event_type='ResalePayoutPaid' AND payload->'data'->>'payout_id'=$1",
        [payout.id],
      )
    ).rows;
    expect(announced).toHaveLength(1);
    expect(announced[0].message_key).toBe(message.data.listing_id);
    expect(announced[0].payload.data).toMatchObject({
      resale_order_id: message.data.resale_order_id,
      seller_id: subject(seller),
      amount_vnd: 57000,
    });
    const actions = (
      await f.repo.pool.query(
        "SELECT payload->'data'->>'action' AS action FROM outbox_events WHERE event_type='AuditRecorded' AND message_key=$1",
        [payout.id],
      )
    ).rows.map((row) => row.action);
    expect(actions).toEqual(
      expect.arrayContaining(["RESALE_PAYOUT_HELD", "RESALE_PAYOUT_RESUMED", "RESALE_PAYOUT_PAID"]),
    );
  });

  it("rolls back the accrual when its audit record cannot be written", async () => {
    const message = released();
    await f.admin.query(
      "ALTER TABLE outbox_events ADD CONSTRAINT synthetic_resale_accrual CHECK (event_type <> 'AuditRecorded' OR payload->'data'->>'action' <> 'RESALE_PAYOUT_ACCRUED') NOT VALID",
    );
    try {
      expect(await f.inbox.process(f.record(message))).toBe("dead-lettered");
    } finally {
      await f.admin.query("ALTER TABLE outbox_events DROP CONSTRAINT synthetic_resale_accrual");
    }
    expect(await payoutOf(message.data.escrow_id)).toBeUndefined();
    expect(
      (
        await f.repo.pool.query(
          "SELECT 1 FROM ledger_transactions WHERE kind='RESALE_ACCRUAL' AND order_id NOT IN (SELECT id FROM resale_payouts)",
        )
      ).rowCount,
    ).toBe(0);
    expect(await f.deliver({ ...message, message_id: randomUUID() })).toBe("processed");
    expect((await payoutOf(message.data.escrow_id)).status).toBe("PENDING_APPROVAL");
  });
});
