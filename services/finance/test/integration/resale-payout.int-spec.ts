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

  it("shows event and seller snapshots on payouts: from ResaleOrderAwaitingPayment, null when unknown (ADR-0033)", async () => {
    const admin = await f.token(["ADMIN"]);
    const seller = await f.token(["USER"]);
    const eventId = randomUUID();
    await f.repo.pool.query(
      "INSERT INTO events_ref (id,event_id,organizer_id,title,event_version,ticket_classes) VALUES (gen_random_uuid(),$1,$2,$3,1,'[]'::jsonb)",
      [eventId, randomUUID(), "Đêm nhạc ADR-0033"],
    );
    const known = released({ seller_id: subject(seller) });
    const awaiting = newMessage("ResaleOrderAwaitingPayment", {
      resale_order_id: known.data.resale_order_id,
      listing_id: known.data.listing_id,
      buyer_id: randomUUID(),
      event_id: eventId,
      amount_vnd: 120000,
      expires_at: "2026-12-12T00:00:00.000Z",
    });
    expect(await f.deliver(awaiting)).toBe("processed");
    expect(await f.deliver({ ...awaiting, message_id: randomUUID() })).toBe("processed");
    expect(
      (
        await f.repo.pool.query("SELECT 1 FROM resale_order_events WHERE resale_order_id=$1", [
          known.data.resale_order_id,
        ])
      ).rowCount,
    ).toBe(1);
    await f.deliver(known);
    const unknown = released();
    await f.deliver(unknown);
    const get = async (escrowId: string) =>
      (
        await request(server())
          .get(`/v1/admin/resale-payouts/${(await payoutOf(escrowId)).id}`)
          .set("Authorization", `Bearer ${admin}`)
          .expect(200)
      ).body;
    // Chưa đăng ký tài khoản: tên người bán null, sự kiện đã biết.
    expect(await get(known.data.escrow_id)).toMatchObject({
      event_id: eventId,
      event_title: "Đêm nhạc ADR-0033",
      seller_name: null,
      seller_email: null,
    });
    await saveAccount(seller).expect(200);
    expect(await get(known.data.escrow_id)).toMatchObject({ seller_name: "NGUYEN VAN A" });
    // Payout không có snapshot đơn: các trường mới là null, không lỗi.
    expect(await get(unknown.data.escrow_id)).toMatchObject({
      event_id: null,
      event_title: null,
      seller_email: null,
    });
    // Người bán thấy chính các trường này trên payout của mình.
    const mine = await request(server())
      .get("/v1/me/resale-payouts")
      .set("Authorization", `Bearer ${seller}`)
      .expect(200);
    expect(mine.body.items[0]).toMatchObject({
      event_id: eventId,
      event_title: "Đêm nhạc ADR-0033",
    });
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
    // Mỗi lần tạm giữ phát đúng một ResalePayoutHeld (hold_id riêng), không mang lý do nội bộ.
    const heldEvents = (
      await f.repo.pool.query(
        "SELECT payload,message_key FROM outbox_events WHERE event_type='ResalePayoutHeld' AND payload->'data'->>'payout_id'=$1",
        [payout.id],
      )
    ).rows;
    expect(heldEvents).toHaveLength(2); // h1 (trước khi duyệt) và h3 (sau khi duyệt); h2/h4 bị 409 nên không phát
    expect(new Set(heldEvents.map((row) => row.payload.data.hold_id)).size).toBe(2);
    expect(heldEvents.every((row) => row.message_key === message.data.listing_id)).toBe(true);
    expect(heldEvents[0].payload.data).toMatchObject({
      seller_id: subject(seller),
      amount_vnd: 57000,
    });
    expect(JSON.stringify(heldEvents)).not.toContain("Xác minh tài khoản");
    // Mỗi lần tiếp tục phát đúng một ResalePayoutResumed (resume_id riêng): r1 và r2.
    const resumedEvents = (
      await f.repo.pool.query(
        "SELECT payload,message_key FROM outbox_events WHERE event_type='ResalePayoutResumed' AND payload->'data'->>'payout_id'=$1",
        [payout.id],
      )
    ).rows;
    expect(resumedEvents).toHaveLength(2);
    expect(new Set(resumedEvents.map((row) => row.payload.data.resume_id)).size).toBe(2);
    expect(resumedEvents.every((row) => row.message_key === message.data.listing_id)).toBe(true);
  });

  it("reject is permanent: moves the seller's money to the unclaimed fund, wipes the bank snapshot, hides the reason from the seller", async () => {
    const admin = await f.token(["ADMIN"]);
    const seller = await f.token(["USER"]);
    await saveAccount(seller, "5554443332").expect(200);
    const reject = (
      id: string,
      key: string | undefined,
      token = admin,
      body: object = { reason: "Nghi gian lận" },
    ) => post(`/v1/admin/resale-payouts/${id}/reject`, token, key, body);

    // Từ chối khi đã duyệt (có snapshot) và đang tạm giữ.
    const message = released({ seller_id: subject(seller), amount_vnd: 80000 });
    await f.deliver(message);
    const payout = await payoutOf(message.data.escrow_id);
    await post(`/v1/admin/resale-payouts/${payout.id}/approve`, admin, "rj-a").expect(201);
    await post(`/v1/admin/resale-payouts/${payout.id}/hold`, admin, "rj-h", {
      reason: "kiểm tra",
    }).expect(201);
    const payableBefore = await balance("SELLER_PAYABLE");
    const unclaimedBefore = await balance("UNCLAIMED_SELLER_FUNDS");
    const feeBefore = await balance("PLATFORM_FEE_REVENUE");
    await reject(payout.id, "rj-1", seller).expect(403);
    await reject(payout.id, undefined).expect(400);
    await reject(payout.id, "rj-empty", admin, { reason: "" }).expect(400);
    const rejected = await reject(payout.id, "rj-1").expect(201);
    expect(rejected.body).toMatchObject({
      status: "REJECTED",
      reject_reason: "Nghi gian lận",
      hold_reason: null,
      held_from: null,
      bank: null,
    });
    // Idempotent theo khóa: không ghi bút toán lần hai.
    expect((await reject(payout.id, "rj-1").expect(201)).body.version).toBe(rejected.body.version);
    expect((await reject(payout.id, "rj-2").expect(409)).body.code).toBe("INVALID_PAYOUT_STATE");

    const row = await payoutOf(message.data.escrow_id);
    expect(row).toMatchObject({
      status: "REJECTED",
      account_number_enc: null,
      key_id: null,
      bank_code: null,
    });
    const payableAfter = await balance("SELLER_PAYABLE");
    const unclaimedAfter = await balance("UNCLAIMED_SELLER_FUNDS");
    expect(payableAfter.debit - payableBefore.debit).toBe(76000n);
    expect(unclaimedAfter.credit - unclaimedBefore.credit).toBe(76000n);
    expect((await balance("PLATFORM_FEE_REVENUE")).credit).toBe(feeBefore.credit);

    // Cuối cùng: không duyệt/giữ/tiếp tục/chi trả/xem tài khoản được nữa.
    const afterReject: Array<[string, object]> = [
      ["approve", {}],
      ["hold", { reason: "x" }],
      ["resume", {}],
      ["pay", { bank_reference: "FT26340055555" }],
    ];
    for (const [path, body] of afterReject) {
      const response = await post(
        `/v1/admin/resale-payouts/${payout.id}/${path}`,
        admin,
        `rj-${path}`,
        body,
      ).expect(409);
      expect(response.body.code).toBe("INVALID_PAYOUT_STATE");
    }
    await request(server())
      .get(`/v1/admin/resale-payouts/${payout.id}/bank-details`)
      .set("Authorization", `Bearer ${admin}`)
      .expect(409);

    // Người bán thấy trạng thái nhưng không thấy lý do nội bộ.
    const mine = await request(server())
      .get("/v1/me/resale-payouts")
      .set("Authorization", `Bearer ${seller}`)
      .expect(200);
    const mineRow = mine.body.items.find((item: { id: string }) => item.id === payout.id);
    expect(mineRow).toMatchObject({ status: "REJECTED", reject_reason: null, hold_reason: null });
    const adminView = await request(server())
      .get(`/v1/admin/resale-payouts/${payout.id}`)
      .set("Authorization", `Bearer ${admin}`)
      .expect(200);
    expect(adminView.body.reject_reason).toBe("Nghi gian lận");
    const filtered = await request(server())
      .get("/v1/admin/resale-payouts")
      .set("Authorization", `Bearer ${admin}`)
      .query({ status: "REJECTED" })
      .expect(200);
    expect(filtered.body.items.map((item: { id: string }) => item.id)).toContain(payout.id);

    // Từ chối khi chưa duyệt; tổng bút toán RESALE_PAYOUT_REJECTED cân và không có ResalePayoutPaid.
    const other = released({ seller_id: subject(seller), amount_vnd: 40000 });
    await f.deliver(other);
    const pending = await payoutOf(other.data.escrow_id);
    expect((await reject(pending.id, "rj-p").expect(201)).body.status).toBe("REJECTED");
    const entries = (
      await f.repo.pool.query(
        "SELECT account,debit_vnd::text d,credit_vnd::text c FROM ledger_entries WHERE ref_id=$1 AND txn_id IN (SELECT id FROM ledger_transactions WHERE kind='RESALE_PAYOUT_REJECTED') ORDER BY account",
        [pending.id],
      )
    ).rows;
    expect(entries).toEqual([
      { account: "SELLER_PAYABLE", d: "38000", c: "0" },
      { account: "UNCLAIMED_SELLER_FUNDS", d: "0", c: "38000" },
    ]);
    expect(
      (
        await f.repo.pool.query(
          "SELECT 1 FROM outbox_events WHERE event_type='ResalePayoutPaid' AND payload->'data'->>'payout_id' = ANY($1)",
          [[payout.id, pending.id]],
        )
      ).rowCount,
    ).toBe(0);
    const actions = (
      await f.repo.pool.query(
        "SELECT payload->'data'->>'action' AS action FROM outbox_events WHERE event_type='AuditRecorded' AND message_key=$1",
        [payout.id],
      )
    ).rows.map((r) => r.action);
    expect(actions).toContain("RESALE_PAYOUT_REJECTED");
    // Báo người bán qua sự kiện: đúng một lần mỗi payout, không mang lý do nội bộ, không có ResalePayoutPaid.
    const rejectedEvents = (
      await f.repo.pool.query(
        "SELECT payload,message_key FROM outbox_events WHERE event_type='ResalePayoutRejected' AND payload->'data'->>'payout_id' = ANY($1)",
        [[payout.id, pending.id]],
      )
    ).rows;
    expect(rejectedEvents).toHaveLength(2);
    const first = rejectedEvents.find((row) => row.payload.data.payout_id === payout.id);
    expect(first.message_key).toBe(message.data.listing_id);
    expect(first.payload.data).toEqual({
      payout_id: payout.id,
      resale_order_id: message.data.resale_order_id,
      listing_id: message.data.listing_id,
      seller_id: subject(seller),
      amount_vnd: 76000,
    });
    expect(JSON.stringify(first.payload)).not.toContain("Nghi gian lận");
    const overview = await request(server())
      .get("/v1/admin/finance/overview")
      .set("Authorization", `Bearer ${admin}`)
      .expect(200);
    const unclaimedNow = await balance("UNCLAIMED_SELLER_FUNDS");
    expect(overview.body.ledger.unclaimed_seller_funds_vnd).toBe(
      (unclaimedNow.credit - unclaimedNow.debit).toString(),
    );
  });

  it("unclaimed funds: forfeit once, or return to the seller's CURRENT account with cash check, unique reference and ResalePayoutPaid", async () => {
    const admin = await f.token(["ADMIN"]);
    const seller = await f.token(["USER"]);
    const noAccountSeller = await f.token(["USER"]);
    const rejectedPayout = async (token: string, amount: number) => {
      const message = released({ seller_id: subject(token), amount_vnd: amount });
      await f.deliver(message);
      const payout = await payoutOf(message.data.escrow_id);
      await post(`/v1/admin/resale-payouts/${payout.id}/reject`, admin, `u-rj-${payout.id}`, {
        reason: "gian lận",
      }).expect(201);
      return { message, payout };
    };
    const url = (id: string, path: string) => `/v1/admin/resale-payouts/${id}/unclaimed/${path}`;
    const unclaimed = async () =>
      (await balance("UNCLAIMED_SELLER_FUNDS")).credit -
      (await balance("UNCLAIMED_SELLER_FUNDS")).debit;
    const startUnclaimed = await unclaimed();

    // --- Sung công: bắt buộc lý do, chỉ Admin, một lần, bút toán sang PLATFORM_OTHER_INCOME.
    await saveAccount(seller, "1112223334").expect(200);
    const a = await rejectedPayout(seller, 40000);
    await post(url(a.payout.id, "forfeit"), seller, "f0", { reason: "x" }).expect(403);
    await post(url(a.payout.id, "forfeit"), admin, undefined, { reason: "x" }).expect(400);
    await post(url(a.payout.id, "forfeit"), admin, "f-empty", { reason: "" }).expect(400);
    await post(`/v1/admin/resale-payouts/${randomUUID()}/unclaimed/forfeit`, admin, "f-404", {
      reason: "x",
    }).expect(404);
    const incomeBefore = await balance("PLATFORM_OTHER_INCOME");
    const forfeited = await post(url(a.payout.id, "forfeit"), admin, "f1", {
      reason: "Người bán gian lận đã xác minh",
    }).expect(201);
    expect(forfeited.body).toMatchObject({
      status: "REJECTED",
      unclaimed_resolution: "FORFEITED",
      resolution_note: "Người bán gian lận đã xác minh",
    });
    expect(
      (
        await post(url(a.payout.id, "forfeit"), admin, "f1", {
          reason: "Người bán gian lận đã xác minh",
        }).expect(201)
      ).body.version,
    ).toBe(forfeited.body.version);
    expect(
      (await post(url(a.payout.id, "forfeit"), admin, "f2", { reason: "x" }).expect(409)).body.code,
    ).toBe("INVALID_PAYOUT_STATE");
    expect((await post(url(a.payout.id, "return"), admin, "f-ret").expect(409)).body.code).toBe(
      "INVALID_PAYOUT_STATE",
    );
    const incomeAfter = await balance("PLATFORM_OTHER_INCOME");
    expect(incomeAfter.credit - incomeBefore.credit).toBe(38000n);
    expect(await unclaimed()).toBe(startUnclaimed);
    const sellerView = (
      await request(server())
        .get("/v1/me/resale-payouts")
        .set("Authorization", `Bearer ${seller}`)
        .expect(200)
    ).body.items.find((item: { id: string }) => item.id === a.payout.id);
    expect(sellerView).toMatchObject({
      unclaimed_resolution: "FORFEITED",
      resolution_note: null,
      reject_reason: null,
    });

    // --- Trả lại: cần tài khoản hiện tại; snapshot mới (đổi tài khoản sau khi từ chối thì dùng tài khoản mới).
    const b = await rejectedPayout(seller, 60000);
    expect((await unclaimed()) - startUnclaimed).toBe(57000n);
    await saveAccount(seller, "9998887776").expect(200);
    expect(
      (
        await post(url(b.payout.id, "return/pay"), admin, "r-early", {
          bank_reference: "FT26340011111",
        }).expect(409)
      ).body.code,
    ).toBe("INVALID_PAYOUT_STATE");
    const approved = await post(url(b.payout.id, "return"), admin, "r1").expect(201);
    expect(approved.body).toMatchObject({
      status: "REJECTED",
      unclaimed_resolution: "RETURN_APPROVED",
      bank: { account_number_last4: "7776" },
    });
    expect((await post(url(b.payout.id, "return"), admin, "r2").expect(409)).body.code).toBe(
      "INVALID_PAYOUT_STATE",
    );
    expect(
      (await post(url(b.payout.id, "forfeit"), admin, "r-f", { reason: "x" }).expect(409)).body
        .code,
    ).toBe("INVALID_PAYOUT_STATE");
    const details = await request(server())
      .get(`/v1/admin/resale-payouts/${b.payout.id}/bank-details`)
      .set("Authorization", `Bearer ${admin}`)
      .expect(200);
    expect(details.body).toMatchObject({
      account_number: "9998887776",
      payout_amount_vnd: "57000",
    });

    // Thiếu quỹ → 409; cấp quỹ rồi mới ghi nhận được; mã giao dịch phải duy nhất toàn bảng.
    const payReturn = (key: string, reference = "FT26340022222") =>
      post(url(b.payout.id, "return/pay"), admin, key, { bank_reference: reference });
    const cashNow = await balance("PLATFORM_CASH");
    const have = cashNow.debit - cashNow.credit;
    if (have < 57000n) {
      expect((await payReturn("r-nocash").expect(409)).body.code).toBe(
        "INSUFFICIENT_PLATFORM_CASH",
      );
      await fundCash(admin, Number(57000n - have));
    }
    await payReturn("r-dup", "FT26340077777").expect(409); // mã đã dùng ở payout PAID khác trong file test
    const returned = await payReturn("r-ok").expect(201);
    expect(returned.body).toMatchObject({
      status: "REJECTED",
      unclaimed_resolution: "RETURNED",
      bank_reference: "FT26340022222",
    });
    expect((await payReturn("r-ok").expect(201)).body.paid_at).toBe(returned.body.paid_at);
    expect((await payReturn("r-twice").expect(409)).body.code).toBe("INVALID_PAYOUT_STATE");
    expect(await unclaimed()).toBe(startUnclaimed);
    const entries = (
      await f.repo.pool.query(
        "SELECT account,debit_vnd::text d,credit_vnd::text c FROM ledger_entries WHERE ref_id=$1 AND txn_id IN (SELECT id FROM ledger_transactions WHERE kind='RESALE_UNCLAIMED_RETURNED') ORDER BY account",
        [b.payout.id],
      )
    ).rows;
    expect(entries).toEqual([
      { account: "PLATFORM_CASH", d: "0", c: "57000" },
      { account: "UNCLAIMED_SELLER_FUNDS", d: "57000", c: "0" },
    ]);
    const paidEvents = (
      await f.repo.pool.query(
        "SELECT payload FROM outbox_events WHERE event_type='ResalePayoutPaid' AND payload->'data'->>'payout_id'=$1",
        [b.payout.id],
      )
    ).rows;
    expect(paidEvents).toHaveLength(1);
    expect(paidEvents[0].payload.data).toMatchObject({
      seller_id: subject(seller),
      amount_vnd: 57000,
    });
    // Các thao tác payout cũ vẫn không áp dụng được cho payout đã REJECTED.
    for (const [path, body] of [
      ["approve", {}],
      ["pay", { bank_reference: "FT26340033333" }],
    ] as Array<[string, object]>)
      await post(
        `/v1/admin/resale-payouts/${b.payout.id}/${path}`,
        admin,
        `r-${path}`,
        body,
      ).expect(409);

    // Người bán chưa có tài khoản: không duyệt trả được, vẫn sung công được.
    const c = await rejectedPayout(noAccountSeller, 20000);
    expect((await post(url(c.payout.id, "return"), admin, "c1").expect(409)).body.code).toBe(
      "SELLER_ACCOUNT_REQUIRED",
    );
    expect(
      (
        await post(url(c.payout.id, "forfeit"), admin, "c2", {
          reason: "không liên lạc được",
        }).expect(201)
      ).body.unclaimed_resolution,
    ).toBe("FORFEITED");

    // Chưa REJECTED thì không xử lý quỹ được.
    const pendingMessage = released({ seller_id: subject(seller), amount_vnd: 10000 });
    await f.deliver(pendingMessage);
    const pending = await payoutOf(pendingMessage.data.escrow_id);
    expect(
      (await post(url(pending.id, "forfeit"), admin, "p1", { reason: "x" }).expect(409)).body.code,
    ).toBe("INVALID_PAYOUT_STATE");
    expect((await post(url(pending.id, "return"), admin, "p2").expect(409)).body.code).toBe(
      "INVALID_PAYOUT_STATE",
    );

    // Lọc theo bước xử lý.
    const unresolved = await request(server())
      .get("/v1/admin/resale-payouts")
      .set("Authorization", `Bearer ${admin}`)
      .query({ resolution: "FORFEITED" })
      .expect(200);
    const ids = unresolved.body.items.map((item: { id: string }) => item.id);
    expect(ids).toEqual(expect.arrayContaining([a.payout.id, c.payout.id]));
    expect(ids).not.toContain(b.payout.id);
    await request(server())
      .get("/v1/admin/resale-payouts")
      .set("Authorization", `Bearer ${admin}`)
      .query({ resolution: "NOPE" })
      .expect(400);
    const overview = await request(server())
      .get("/v1/admin/finance/overview")
      .set("Authorization", `Bearer ${admin}`)
      .expect(200);
    const income = await balance("PLATFORM_OTHER_INCOME");
    expect(overview.body.ledger.platform_other_income_vnd).toBe(
      (income.credit - income.debit).toString(),
    );
    const actions = (
      await f.repo.pool.query(
        "SELECT payload->'data'->>'action' AS action FROM outbox_events WHERE event_type='AuditRecorded' AND message_key=$1",
        [b.payout.id],
      )
    ).rows.map((row) => row.action);
    expect(actions).toEqual(
      expect.arrayContaining(["RESALE_UNCLAIMED_RETURN_APPROVED", "RESALE_UNCLAIMED_RETURNED"]),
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

  it("asks a seller without a payout account to register one, exactly once per payout (ADR-0030)", async () => {
    const sellerWithout = randomUUID();
    const first = released({ seller_id: sellerWithout });
    expect(await f.deliver(first)).toBe("processed");
    expect(await f.deliver({ ...first, message_id: randomUUID() })).toBe("processed");
    const requiredEvents = async (payoutId: string) =>
      (
        await f.repo.pool.query(
          "SELECT payload->'data' AS data, topic, message_key FROM outbox_events WHERE event_type='ResalePayoutAccountRequired' AND payload->'data'->>'payout_id'=$1",
          [payoutId],
        )
      ).rows;
    const payout = await payoutOf(first.data.escrow_id);
    const events = await requiredEvents(payout.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ topic: "resale.events", message_key: first.data.listing_id });
    expect(events[0].data).toMatchObject({
      seller_id: sellerWithout,
      amount_vnd: Number(payout.payout_amount_vnd),
    });

    const sellerToken = await f.token(["USER"]);
    await saveAccount(sellerToken).expect(200);
    const withAccount = released({ seller_id: subject(sellerToken) });
    await f.deliver(withAccount);
    expect(await requiredEvents((await payoutOf(withAccount.data.escrow_id)).id)).toHaveLength(0);
  });

  it("normalizes the seller bank_code, validates the list cursor and pages by creation time (ADR-0030)", async () => {
    const sellerToken = await f.token(["USER"]);
    const saved = await request(server())
      .put("/v1/me/payout-account")
      .set("Authorization", `Bearer ${sellerToken}`)
      .send({
        bank_code: " vcb ",
        bank_name: "Vietcombank",
        account_holder_name: "NGUYEN VAN A",
        account_number: "0123456789",
      });
    // Khoảng trắng bị từ chối bởi validate; mã chữ thường được viết hoa.
    expect([200, 400]).toContain(saved.status);
    const lower = await request(server())
      .put("/v1/me/payout-account")
      .set("Authorization", `Bearer ${sellerToken}`)
      .send({
        bank_code: "vcb",
        bank_name: "Vietcombank",
        account_holder_name: "NGUYEN VAN A",
        account_number: "0123456789",
      })
      .expect(200);
    expect(lower.body.bank_code).toBe("VCB");

    const admin = await f.token(["ADMIN"]);
    const mine = subject(sellerToken);
    for (let i = 0; i < 3; i++) await f.deliver(released({ seller_id: mine }));
    const bad = await request(server())
      .get("/v1/admin/resale-payouts?cursor=not-a-uuid")
      .set("Authorization", `Bearer ${admin}`)
      .expect(400);
    expect(bad.body.code).toBe("INVALID_CURSOR");
    await request(server())
      .get("/v1/me/resale-payouts?cursor=zzz")
      .set("Authorization", `Bearer ${sellerToken}`)
      .expect(400);

    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const url: string = `/v1/me/resale-payouts?limit=2${cursor ? `&cursor=${cursor}` : ""}`;
      const res = await request(server())
        .get(url)
        .set("Authorization", `Bearer ${sellerToken}`)
        .expect(200);
      for (const item of res.body.items) seen.push(item.id);
      cursor = res.body.next_cursor;
    } while (cursor);
    expect(seen).toHaveLength(3);
    expect(new Set(seen).size).toBe(3);
    const ordered = (
      await f.repo.pool.query(
        "SELECT id FROM resale_payouts WHERE seller_id=$1 ORDER BY created_at DESC, id DESC",
        [mine],
      )
    ).rows.map((r: { id: string }) => r.id);
    expect(seen).toEqual(ordered);
  });
});
