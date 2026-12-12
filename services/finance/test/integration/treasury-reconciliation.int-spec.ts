import { randomBytes, randomUUID } from "node:crypto";
import request from "supertest";
import { fixture } from "../support/finance";

type Fixture = Awaited<ReturnType<typeof fixture>>;

describe("ADR-0030 đối soát quỹ sàn theo cổng, phí cổng, chênh lệch, payout resale (PostgreSQL thật)", () => {
  let f: Fixture;
  let admin: string;
  beforeAll(async () => {
    f = await fixture(true, {
      RESALE_PLATFORM_FEE_RATE: "0.05",
      FINANCE_BANK_ENCRYPTION_KEYS: JSON.stringify({ k1: randomBytes(32).toString("base64") }),
      FINANCE_BANK_ACTIVE_KEY_ID: "k1",
    });
    admin = await f.token(["ADMIN"]);
    await request(f.app.getHttpServer())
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
  });
  afterAll(async () => {
    await f?.close();
  });
  const server = () => f.app.getHttpServer();

  const settle = (body: Record<string, unknown>, key = `k-${randomUUID()}`) =>
    request(server())
      .post("/v1/admin/finance/settlements")
      .set("Authorization", `Bearer ${admin}`)
      .set("Idempotency-Key", key)
      .send({ period_end: "2026-10-03T00:00:00.000Z", ...body });
  const sum = async (account: string, provider?: string | null) => {
    const row = (
      await f.repo.pool.query(
        `SELECT COALESCE(sum(debit_vnd - credit_vnd),0)::text AS b FROM ledger_entries
         WHERE account=$1 AND ($2::boolean OR provider IS NOT DISTINCT FROM $3)`,
        [account, provider === undefined, provider ?? null],
      )
    ).rows[0];
    return BigInt(row.b);
  };
  const confirmOrder = async (provider: "VNPAY" | "MOMO" | "MOCK") => {
    const s = await f.seed();
    await f.pay(s.order.data.payment_id, provider);
    await f.deliver(s.order);
    return s;
  };

  it("keeps receivable per provider: a MOCK settlement cannot clear VNPAY debt", async () => {
    const vn = await confirmOrder("VNPAY");
    const mock = await confirmOrder("MOCK");
    expect(vn.order.data.total_amount_vnd).toBe(220);
    expect(await sum("PROVIDER_RECEIVABLE", "VNPAY")).toBeGreaterThanOrEqual(220n);
    const mockBalance = await sum("PROVIDER_RECEIVABLE", "MOCK");
    expect(mockBalance).toBe(220n);

    const over = await settle({
      provider: "MOCK",
      amount_vnd: String(mockBalance + 1n),
      bank_reference: "MOCK-OVER",
    }).expect(409);
    expect(over.body.code).toBe("EXCEEDS_PROVIDER_RECEIVABLE");
    const ok = await settle({
      provider: "MOCK",
      amount_vnd: "220",
      bank_reference: "MOCK-OK",
    }).expect(201);
    expect(ok.body).toMatchObject({ provider: "MOCK", amount_vnd: "220", fee_amount_vnd: "0" });
    expect(await sum("PROVIDER_RECEIVABLE", "MOCK")).toBe(0n);
    expect(await sum("PROVIDER_RECEIVABLE", "VNPAY")).toBeGreaterThanOrEqual(220n);
    void mock;
  });

  it("books the gateway fee: cash up by amount, receivable down by amount + fee, ledger balanced", async () => {
    await confirmOrder("MOMO");
    const cashBefore = await sum("PLATFORM_CASH");
    const res = await settle({
      provider: "MOMO",
      amount_vnd: "200",
      fee_amount_vnd: "20",
      bank_reference: "MOMO-FEE-1",
      period_start: "2026-10-01T00:00:00.000Z",
    }).expect(201);
    expect(res.body).toMatchObject({ amount_vnd: "200", fee_amount_vnd: "20" });
    expect((await sum("PLATFORM_CASH")) - cashBefore).toBe(200n);
    expect(await sum("PAYMENT_GATEWAY_FEE_EXPENSE")).toBe(20n);
    expect(await sum("PROVIDER_RECEIVABLE", "MOMO")).toBe(0n);
    const all = (
      await f.repo.pool.query(
        "SELECT COALESCE(sum(debit_vnd),0)::text d,COALESCE(sum(credit_vnd),0)::text c FROM ledger_entries",
      )
    ).rows[0];
    expect(all.d).toBe(all.c);
    const stored = (
      await f.repo.pool.query(
        "SELECT fee_amount_vnd::text, period_start, period_end FROM provider_settlements WHERE bank_reference='MOMO-FEE-1'",
      )
    ).rows[0];
    expect(stored.fee_amount_vnd).toBe("20");
    expect(stored.period_start).not.toBeNull();

    const overview = await request(server())
      .get("/v1/admin/finance/overview")
      .set("Authorization", `Bearer ${admin}`)
      .expect(200);
    expect(overview.body.ledger.payment_gateway_fee_expense_vnd).toBe("20");
    expect(overview.body.ledger.provider_receivable_by_provider).toEqual(
      expect.arrayContaining([{ provider: "MOMO", balance_vnd: "0" }]),
    );
  });

  it("rejects amount + fee above the provider receivable, replayed keys and invalid fee/period", async () => {
    await confirmOrder("MOMO");
    const over = await settle({
      provider: "MOMO",
      amount_vnd: "210",
      fee_amount_vnd: "11",
      bank_reference: "MOMO-OVER",
    }).expect(409);
    expect(over.body.code).toBe("EXCEEDS_PROVIDER_RECEIVABLE");
    for (const fee of ["-1", "1.5", "abc", "01"])
      await settle({
        provider: "MOMO",
        amount_vnd: "10",
        fee_amount_vnd: fee,
        bank_reference: `MOMO-BADFEE-${fee}`,
      }).expect(400);
    await settle({
      provider: "MOMO",
      amount_vnd: "10",
      bank_reference: "MOMO-FUTURE",
      period_end: new Date(Date.now() + 86_400_000).toISOString(),
    }).expect(400);
    await settle({
      provider: "MOMO",
      amount_vnd: "10",
      bank_reference: "MOMO-RANGE",
      period_start: "2026-10-05T00:00:00.000Z",
    }).expect(400);
    // Trùng (provider, bank_reference) vẫn 409; cùng Idempotency-Key + cùng body trả lại kết quả cũ.
    await settle(
      { provider: "MOMO", amount_vnd: "10", bank_reference: "MOMO-DUP" },
      "same-key",
    ).expect(201);
    await settle(
      { provider: "MOMO", amount_vnd: "10", bank_reference: "MOMO-DUP" },
      "same-key",
    ).expect(201);
    await settle({ provider: "MOMO", amount_vnd: "10", bank_reference: "MOMO-DUP" }).expect(409);
    expect(
      (
        await f.repo.pool.query(
          "SELECT 1 FROM provider_settlements WHERE bank_reference='MOMO-DUP'",
        )
      ).rowCount,
    ).toBe(1);
  });

  it("records a REFUND_AMOUNT_MISMATCH discrepancy once and lists it with a cursor", async () => {
    const s = await confirmOrder("VNPAY");
    const wrong = s.refund(100);
    expect(await f.deliver(wrong)).toBe("processed");
    expect(await f.deliver({ ...wrong, message_id: randomUUID() })).toBe("processed");
    const rows = (
      await f.repo.pool.query(
        "SELECT expected_vnd::text, received_vnd::text, details FROM finance_discrepancies WHERE resource_id=$1",
        [s.order.data.order_id],
      )
    ).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ expected_vnd: "220", received_vnd: "100" });
    expect(rows[0].details).toMatchObject({
      refund_id: wrong.data.refund_id,
      payment_matches: true,
    });
    // Không đảo bút toán: không có bút toán REFUND cho đơn này.
    expect(
      (
        await f.repo.pool.query(
          "SELECT 1 FROM ledger_transactions WHERE order_id=$1 AND kind='REFUND'",
          [s.order.data.order_id],
        )
      ).rowCount,
    ).toBe(0);
    const s2 = await confirmOrder("VNPAY");
    await f.deliver(s2.refund(5));

    const page1 = await request(server())
      .get("/v1/admin/finance/discrepancies?limit=1")
      .set("Authorization", `Bearer ${admin}`)
      .expect(200);
    expect(page1.body.items).toHaveLength(1);
    expect(page1.body.next_cursor).toBe(page1.body.items[0].id);
    const page2 = await request(server())
      .get(`/v1/admin/finance/discrepancies?limit=5&cursor=${page1.body.next_cursor}`)
      .set("Authorization", `Bearer ${admin}`)
      .expect(200);
    expect(page2.body.items.length).toBeGreaterThanOrEqual(1);
    expect(page2.body.items.map((i: { id: string }) => i.id)).not.toContain(page1.body.items[0].id);
    expect(page1.body.items[0]).toMatchObject({
      kind: "REFUND_AMOUNT_MISMATCH",
      resource_type: "order",
    });
    await request(server())
      .get("/v1/admin/finance/discrepancies?cursor=not-a-uuid")
      .set("Authorization", `Bearer ${admin}`)
      .expect(400);
    const seller = await f.token(["USER"]);
    await request(server())
      .get("/v1/admin/finance/discrepancies")
      .set("Authorization", `Bearer ${seller}`)
      .expect(403);
  });

  it("retries OrderConfirmed until the payment provider is known instead of mis-attributing it", async () => {
    const s = await f.seed();
    expect(await f.inbox.process(f.record(s.order))).not.toBe("processed");
    expect(
      (await f.repo.pool.query("SELECT 1 FROM finance_orders WHERE id=$1", [s.order.data.order_id]))
        .rowCount,
    ).toBe(0);
    await f.pay(s.order.data.payment_id, "MOCK");
    f.dead.length = 0;
    expect(await f.deliver({ ...s.order, message_id: randomUUID() })).toBe("processed");
    expect(await sum("PROVIDER_RECEIVABLE", "MOCK")).toBeGreaterThanOrEqual(220n);
  });

  describe("ledger read APIs (demo money flow)", () => {
    it("trial balance is balanced and lists the gateway receivable per provider", async () => {
      const s = await confirmOrder("MOCK");
      const res = await request(server())
        .get("/v1/admin/finance/ledger/trial-balance")
        .set("Authorization", `Bearer ${admin}`)
        .expect(200);
      expect(res.body.balanced).toBe(true);
      expect(res.body.total_debit_vnd).toBe(res.body.total_credit_vnd);
      expect(res.body.unbalanced_transactions).toBe(0);
      const mockReceivable = res.body.accounts.find(
        (a: { account: string; provider: string | null }) =>
          a.account === "PROVIDER_RECEIVABLE" && a.provider === "MOCK",
      );
      expect(BigInt(mockReceivable.net_vnd)).toBeGreaterThanOrEqual(220n);
      const debit = res.body.accounts.reduce(
        (sum: bigint, a: { debit_vnd: string }) => sum + BigInt(a.debit_vnd),
        0n,
      );
      expect(debit.toString()).toBe(res.body.total_debit_vnd);
      void s;
    });
    it("lists entries of one order (net zero), supports kind filter and validates input", async () => {
      const s = await confirmOrder("VNPAY");
      const res = await request(server())
        .get(`/v1/admin/finance/ledger/entries?ref_id=${s.order.data.order_id}`)
        .set("Authorization", `Bearer ${admin}`)
        .expect(200);
      expect(res.body.items.length).toBeGreaterThanOrEqual(2);
      expect(res.body.items.every((e: { kind: string }) => e.kind === "SALE")).toBe(true);
      expect(res.body.page_net_vnd).toBe("0");
      const none = await request(server())
        .get(`/v1/admin/finance/ledger/entries?ref_id=${s.order.data.order_id}&kind=REFUND`)
        .set("Authorization", `Bearer ${admin}`)
        .expect(200);
      expect(none.body.items).toEqual([]);
      await request(server())
        .get("/v1/admin/finance/ledger/entries?ref_id=not-a-uuid")
        .set("Authorization", `Bearer ${admin}`)
        .expect(400);
      await request(server())
        .get("/v1/admin/finance/ledger/trial-balance")
        .set("Authorization", `Bearer ${await f.token(["USER"])}`)
        .expect(403);
    });
  });
});
