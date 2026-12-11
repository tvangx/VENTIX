import { randomBytes, randomUUID } from "node:crypto";
import request from "supertest";
import { newMessage } from "@ticketing/event-contracts";
import { fixture } from "../support/finance";

type Fixture = Awaited<ReturnType<typeof fixture>>;

const subjectOf = (token: string): string =>
  JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()).sub;

const TEST_KEY_1 = randomBytes(32).toString("base64");
const TEST_KEY_2 = randomBytes(32).toString("base64");

describe("T-406 Tài khoản ngân hàng PII, đối soát quỹ sàn, Payout & Clawback (PostgreSQL thật)", () => {
  let f: Fixture;

  beforeAll(async () => {
    f = await fixture(true, {
      PLATFORM_FEE_RATE: "0.05",
      PAYOUT_HOLD_HOURS: "0",
      FINANCE_BANK_ENCRYPTION_KEYS: JSON.stringify({ k1: TEST_KEY_1, k2: TEST_KEY_2 }),
      FINANCE_BANK_ACTIVE_KEY_ID: "k1",
    });
  });

  afterAll(async () => {
    await f?.close();
  });

  async function seedEvent(
    opts: {
      organizerId?: string;
      ended?: boolean;
      title?: string;
    } = {},
  ) {
    const eventId = randomUUID();
    const organizerId = opts.organizerId ?? randomUUID();
    const ticketClassId = randomUUID();
    const startAt = opts.ended === false ? "2027-06-01T10:00:00.000Z" : "2026-10-01T10:00:00.000Z";
    const endAt = opts.ended === false ? "2027-06-02T10:00:00.000Z" : "2026-10-02T10:00:00.000Z";
    await f.deliver(
      newMessage(
        "EventApproved",
        {
          event_id: eventId,
          organizer_id: organizerId,
          title: opts.title ?? "T-406 Concert",
          start_at: startAt,
          end_at: endAt,
          event_version: 1,
          seat_map_version: 1,
          ticket_classes: [
            {
              id: ticketClassId,
              name: "Standard",
              price_vnd: 110000,
              capacity: 1000,
              kind: "GA",
            },
          ],
          sale_phases: [],
        },
        { version: 2 },
      ),
    );
    return { eventId, organizerId, ticketClassId };
  }

  async function confirmOrder(
    eventId: string,
    ticketClassId: string,
    ticketGross = 110000,
    merchGross = 110000,
  ) {
    const orderId = randomUUID();
    const paymentId = randomUUID();
    const items: Array<{
      order_item_id: string;
      item_type: "TICKET_GA" | "MERCH";
      ref_id: string;
      quantity: number;
      unit_price_vnd: number;
    }> = [];
    if (ticketGross > 0) {
      items.push({
        order_item_id: randomUUID(),
        item_type: "TICKET_GA",
        ref_id: ticketClassId,
        quantity: 1,
        unit_price_vnd: ticketGross,
      });
    }
    if (merchGross > 0) {
      items.push({
        order_item_id: randomUUID(),
        item_type: "MERCH",
        ref_id: randomUUID(),
        quantity: 1,
        unit_price_vnd: merchGross,
      });
    }
    await f.deliver(
      newMessage("OrderConfirmed", {
        order_id: orderId,
        user_id: randomUUID(),
        event_id: eventId,
        payment_id: paymentId,
        items,
        ticket_amount_vnd: ticketGross,
        merch_amount_vnd: merchGross,
        total_amount_vnd: ticketGross + merchGross,
        confirmed_at: "2026-10-01T12:00:00.000Z",
      }),
    );
    return { orderId, paymentId, totalGross: ticketGross + merchGross };
  }

  async function assertAllLedgerBalanced() {
    const { rows } = await f.repo.pool.query(
      "SELECT txn_id FROM ledger_entries GROUP BY txn_id HAVING sum(debit_vnd) <> sum(credit_vnd)",
    );
    expect(rows).toEqual([]);
  }

  it("mã hóa số tài khoản ngân hàng (AES-256-GCM), hỗ trợ mặc định + ghi đè theo sự kiện và cách ly tenant", async () => {
    const ev = await seedEvent();
    const orgToken = await f.token(["ORGANIZER"], ev.organizerId);
    const otherOrgToken = await f.token(["ORGANIZER"], randomUUID());
    const adminToken = await f.token(["ADMIN"]);
    const userToken = await f.token(["USER"]);

    // USER bị 403; Admin thiếu organizer_id bị 400
    await request(f.app.getHttpServer())
      .get("/v1/organizer/payout-accounts")
      .set("Authorization", `Bearer ${userToken}`)
      .expect(403);
    await request(f.app.getHttpServer())
      .get("/v1/organizer/payout-accounts")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(400);

    // Chưa có tài khoản
    const emptyRes = await request(f.app.getHttpServer())
      .get(`/v1/organizer/events/${ev.eventId}/payout-account`)
      .set("Authorization", `Bearer ${orgToken}`)
      .expect(200);
    expect(emptyRes.body.effective_source).toBeNull();
    expect(emptyRes.body.effective_account).toBeNull();

    // Cấu hình tài khoản mặc định của Organizer
    const defaultRes = await request(f.app.getHttpServer())
      .put("/v1/organizer/payout-accounts/default")
      .set("Authorization", `Bearer ${orgToken}`)
      .send({
        bank_code: "vcb",
        bank_name: "Vietcombank",
        branch_name: "Hoan Kiem",
        account_holder_name: "CONG TY SU KIEN A",
        account_number: "0123-4567 8901",
        tax_code: "0101234567",
      })
      .expect(200);
    expect(defaultRes.body).toMatchObject({
      organizer_id: ev.organizerId,
      event_id: null,
      scope: "ORGANIZER_DEFAULT",
      bank_code: "VCB",
      account_number_masked: "********8901",
      account_number_last4: "8901",
    });
    expect(JSON.stringify(defaultRes.body)).not.toContain("012345678901");

    // Kiểm tra dữ liệu thô trong DB & outbox không lộ plaintext
    const { rows: rawDb } = await f.repo.pool.query(
      "SELECT account_number_enc, key_id FROM organizer_payout_accounts WHERE id=$1",
      [defaultRes.body.id],
    );
    expect(rawDb[0].key_id).toBe("k1");
    expect((rawDb[0].account_number_enc as Buffer).toString("utf8")).not.toContain("012345678901");
    const { rows: auditRows } = await f.repo.pool.query(
      "SELECT payload FROM outbox_events WHERE event_type='AuditRecorded' AND payload->'data'->>'resource_id'=$1",
      [defaultRes.body.id],
    );
    expect(auditRows).toHaveLength(1);
    expect(JSON.stringify(auditRows[0].payload)).not.toContain("012345678901");

    // Event resolution trả về ORGANIZER_DEFAULT
    const resolvedDefault = await request(f.app.getHttpServer())
      .get(`/v1/organizer/events/${ev.eventId}/payout-account`)
      .set("Authorization", `Bearer ${orgToken}`)
      .expect(200);
    expect(resolvedDefault.body.effective_source).toBe("ORGANIZER_DEFAULT");
    expect(resolvedDefault.body.effective_account.id).toBe(defaultRes.body.id);

    // Organizer khác bị 403
    await request(f.app.getHttpServer())
      .get(`/v1/organizer/events/${ev.eventId}/payout-account`)
      .set("Authorization", `Bearer ${otherOrgToken}`)
      .expect(403);
    await request(f.app.getHttpServer())
      .put(`/v1/organizer/events/${ev.eventId}/payout-account`)
      .set("Authorization", `Bearer ${otherOrgToken}`)
      .send({
        bank_code: "TCB",
        bank_name: "Techcombank",
        account_holder_name: "ATTACKER",
        account_number: "999988887777",
      })
      .expect(403);

    // Cấu hình ghi đè riêng cho sự kiện
    const overrideRes = await request(f.app.getHttpServer())
      .put(`/v1/organizer/events/${ev.eventId}/payout-account`)
      .set("Authorization", `Bearer ${orgToken}`)
      .send({
        bank_code: "TCB",
        bank_name: "Techcombank",
        account_holder_name: "SU KIEN RIENG",
        account_number: "190311112222",
      })
      .expect(200);
    expect(overrideRes.body.scope).toBe("EVENT_OVERRIDE");
    expect(overrideRes.body.account_number_masked).toBe("********2222");

    // Event resolution ưu tiên EVENT_OVERRIDE
    const resolvedOverride = await request(f.app.getHttpServer())
      .get(`/v1/organizer/events/${ev.eventId}/payout-account`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(resolvedOverride.body.effective_source).toBe("EVENT_OVERRIDE");
    expect(resolvedOverride.body.effective_account.account_number_last4).toBe("2222");

    // Admin xem danh sách tài khoản theo organizer_id
    const adminList = await request(f.app.getHttpServer())
      .get(`/v1/organizer/payout-accounts?organizer_id=${ev.organizerId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(adminList.body.default_account.account_number_last4).toBe("8901");
    expect(adminList.body.event_overrides).toHaveLength(1);

    // Xóa ghi đè sự kiện -> quay về mặc định
    const delRes = await request(f.app.getHttpServer())
      .delete(`/v1/organizer/events/${ev.eventId}/payout-account`)
      .set("Authorization", `Bearer ${orgToken}`)
      .expect(200);
    expect(delRes.body).toEqual({ deleted: true, event_id: ev.eventId });
    const afterDel = await request(f.app.getHttpServer())
      .get(`/v1/organizer/events/${ev.eventId}/payout-account`)
      .set("Authorization", `Bearer ${orgToken}`)
      .expect(200);
    expect(afterDel.body.effective_source).toBe("ORGANIZER_DEFAULT");
    expect(afterDel.body.event_override).toBeNull();
  });

  it("luồng dòng tiền đầy đủ: Platform account -> Settlement -> Payout create/approve/bank-details/pay + idempotency", async () => {
    const ev = await seedEvent({ title: "Full Flow Show" });
    const orgToken = await f.token(["ORGANIZER"], ev.organizerId);
    const adminToken = await f.token(["ADMIN"]);

    // 3 đơn x 220,000 = 660,000 gross (600,000 net + 60,000 VAT). Phí 5% = 30,000; Organizer = 570,000.
    await confirmOrder(ev.eventId, ev.ticketClassId, 110000, 110000);
    await confirmOrder(ev.eventId, ev.ticketClassId, 110000, 110000);
    await confirmOrder(ev.eventId, ev.ticketClassId, 110000, 110000);

    // Chưa có TK ngân hàng -> summary ineligible NO_BANK_ACCOUNT & create bị 409
    const sumBefore = await request(f.app.getHttpServer())
      .get(`/v1/organizer/events/${ev.eventId}/payout-summary`)
      .set("Authorization", `Bearer ${orgToken}`)
      .expect(200);
    expect(sumBefore.body.eligible_now).toBe(false);
    expect(sumBefore.body.ineligible_reason).toBe("NO_BANK_ACCOUNT");

    await request(f.app.getHttpServer())
      .post(`/v1/organizer/events/${ev.eventId}/payouts`)
      .set("Authorization", `Bearer ${orgToken}`)
      .set("Idempotency-Key", `no-bank-${ev.eventId}`)
      .send({})
      .expect(409);

    // Cấu hình tài khoản ghi đè sự kiện
    await request(f.app.getHttpServer())
      .put(`/v1/organizer/events/${ev.eventId}/payout-account`)
      .set("Authorization", `Bearer ${orgToken}`)
      .send({
        bank_code: "MB",
        bank_name: "MB Bank",
        account_holder_name: "FULL FLOW ORG",
        account_number: "888866664444",
      })
      .expect(200);

    // Summary giờ đã đủ điều kiện
    const sumReady = await request(f.app.getHttpServer())
      .get(`/v1/organizer/events/${ev.eventId}/payout-summary`)
      .set("Authorization", `Bearer ${orgToken}`)
      .expect(200);
    expect(sumReady.body.eligible_now).toBe(true);
    expect(sumReady.body.unsettled).toMatchObject({
      gross_vnd: "660000",
      vat_vnd: "60000",
      net_vnd: "600000",
      ticket_net_vnd: "300000",
      merch_net_vnd: "300000",
      platform_fee_rate: 0.05,
      estimated_platform_fee_vnd: "30000",
      estimated_organizer_share_vnd: "570000",
    });

    // Organizer lập payout + kiểm tra Idempotency-Key
    const createKey = `create-${ev.eventId}`;
    const created = await request(f.app.getHttpServer())
      .post(`/v1/organizer/events/${ev.eventId}/payouts`)
      .set("Authorization", `Bearer ${orgToken}`)
      .set("Idempotency-Key", createKey)
      .send({ note: "Đợt 1" })
      .expect(201);
    expect(created.body).toMatchObject({
      status: "PENDING_APPROVAL",
      event_title: "Full Flow Show",
      gross_vnd: "660000",
      vat_vnd: "60000",
      net_vnd: "600000",
      platform_fee_vnd: "30000",
      organizer_share_vnd: "570000",
      clawback_deducted_vnd: "0",
      payout_amount_vnd: "570000",
      bank_account_source: "EVENT_OVERRIDE",
    });
    const payoutId = created.body.id as string;

    // Replay cùng Idempotency-Key trả cùng đối tượng
    const replay = await request(f.app.getHttpServer())
      .post(`/v1/organizer/events/${ev.eventId}/payouts`)
      .set("Authorization", `Bearer ${orgToken}`)
      .set("Idempotency-Key", createKey)
      .send({ note: "Đợt 1" })
      .expect(201);
    expect(replay.body.id).toBe(payoutId);

    // Cùng Idempotency-Key khác payload -> 422
    const reused = await request(f.app.getHttpServer())
      .post(`/v1/organizer/events/${ev.eventId}/payouts`)
      .set("Authorization", `Bearer ${orgToken}`)
      .set("Idempotency-Key", createKey)
      .send({ note: "Nội dung khác" })
      .expect(422);
    expect(reused.body.code).toBe("IDEMPOTENCY_KEY_REUSED");

    // Xóa tài khoản sự kiện sau khi tạo payout -> snapshot trong payout vẫn còn nguyên và giải mã được
    await request(f.app.getHttpServer())
      .delete(`/v1/organizer/events/${ev.eventId}/payout-account`)
      .set("Authorization", `Bearer ${orgToken}`)
      .expect(200);

    const bankDetails = await request(f.app.getHttpServer())
      .get(`/v1/admin/payouts/${payoutId}/bank-details`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(bankDetails.body).toMatchObject({
      payout_id: payoutId,
      account_number: "888866664444",
      account_number_masked: "********4444",
      bank_code: "MB",
    });
    // Kiểm tra audit PAYOUT_BANK_DETAILS_VIEWED đã ghi vào Outbox và KHÔNG lộ số tài khoản
    const { rows: viewAudits } = await f.repo.pool.query(
      "SELECT payload FROM outbox_events WHERE payload->'data'->>'action'='PAYOUT_BANK_DETAILS_VIEWED' AND payload->'data'->>'resource_id'=$1",
      [payoutId],
    );
    expect(viewAudits).toHaveLength(1);
    expect(JSON.stringify(viewAudits[0].payload)).not.toContain("888866664444");

    // Duyệt payout -> PAYOUT_ACCRUAL
    const approved = await request(f.app.getHttpServer())
      .post(`/v1/admin/payouts/${payoutId}/approve`)
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Idempotency-Key", `approve-${payoutId}`)
      .send({ note: "Đã đối soát" })
      .expect(201);
    expect(approved.body.status).toBe("APPROVED");
    expect(approved.body.ledger_accrued).toBe(true);

    // Chưa ghi nhận tiền về PLATFORM_CASH -> bấm pay bị 409 INSUFFICIENT_PLATFORM_CASH
    const noCash = await request(f.app.getHttpServer())
      .post(`/v1/admin/payouts/${payoutId}/pay`)
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Idempotency-Key", `pay-nocash-${payoutId}`)
      .send({ transfer_mode: "MANUAL_BANK", bank_reference: "FT-NOCASH-001" })
      .expect(409);
    expect(noCash.body.code).toBe("INSUFFICIENT_PLATFORM_CASH");

    // Chưa cấu hình Platform Settlement Account -> settlement bị 409
    const noPlatform = await request(f.app.getHttpServer())
      .post("/v1/admin/finance/settlements")
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Idempotency-Key", "settle-no-platform")
      .send({
        provider: "VNPAY",
        amount_vnd: "660000",
        bank_reference: "VNP-000",
        period_end: "2026-10-03T00:00:00.000Z",
      })
      .expect(409);
    expect(noPlatform.body.code).toBe("PLATFORM_ACCOUNT_NOT_CONFIGURED");

    // Admin cấu hình tài khoản nhận quyết toán của Sàn
    const pAcc = await request(f.app.getHttpServer())
      .put("/v1/admin/finance/platform-account")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        bank_code: "VCB",
        bank_name: "Vietcombank",
        account_holder_name: "CONG TY VENTIX",
        account_number: "990011223344",
        gateway_provider: "VNPAY",
        gateway_merchant_label: "VNPAY-SANDBOX-****AB12",
      })
      .expect(200);
    expect(pAcc.body.account_number_masked).toBe("********3344");
    expect(JSON.stringify(pAcc.body)).not.toContain("990011223344");

    // Không cho đối soát vượt số dư PROVIDER_RECEIVABLE
    const overSettle = await request(f.app.getHttpServer())
      .post("/v1/admin/finance/settlements")
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Idempotency-Key", "settle-over")
      .send({
        provider: "VNPAY",
        amount_vnd: "660001",
        bank_reference: "VNP-OVER",
        period_end: "2026-10-03T00:00:00.000Z",
      })
      .expect(409);
    expect(overSettle.body.code).toBe("EXCEEDS_PROVIDER_RECEIVABLE");

    // Ghi nhận đối soát tiền từ cổng VNPay về quỹ sàn
    const settled = await request(f.app.getHttpServer())
      .post("/v1/admin/finance/settlements")
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Idempotency-Key", "settle-ok-1")
      .send({
        provider: "VNPAY",
        amount_vnd: "660000",
        bank_reference: "VNP-SETTLE-001",
        period_start: "2026-10-01T00:00:00.000Z",
        period_end: "2026-10-03T00:00:00.000Z",
      })
      .expect(201);
    expect(settled.body.amount_vnd).toBe("660000");

    // Trùng bank_reference với key mới bị 409
    await request(f.app.getHttpServer())
      .post("/v1/admin/finance/settlements")
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Idempotency-Key", "settle-dup-ref")
      .send({
        provider: "VNPAY",
        amount_vnd: "100",
        bank_reference: "VNP-SETTLE-001",
        period_end: "2026-10-03T00:00:00.000Z",
      })
      .expect(409);

    // Xác nhận đã chuyển khoản payout -> PAYOUT_DISBURSED
    const paid = await request(f.app.getHttpServer())
      .post(`/v1/admin/payouts/${payoutId}/pay`)
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Idempotency-Key", `pay-ok-${payoutId}`)
      .send({ transfer_mode: "MANUAL_BANK", bank_reference: "FT-VENTIX-0001" })
      .expect(201);
    expect(paid.body).toMatchObject({
      status: "PAID",
      transfer_mode: "MANUAL_BANK",
      bank_reference: "FT-VENTIX-0001",
      payout_amount_vnd: "570000",
    });

    // ADR-0030: mỗi lần chuyển trạng thái phát đúng một OrganizerPayoutStatusChanged cho người yêu cầu, không kèm lý do/tài khoản.
    const statusEvents = await f.repo.pool.query(
      "SELECT payload->'data' AS data FROM outbox_events WHERE event_type='OrganizerPayoutStatusChanged' AND payload->'data'->>'payout_id'=$1 ORDER BY created_at",
      [payoutId],
    );
    expect(
      statusEvents.rows.map((r: { data: { transition: string } }) => r.data.transition),
    ).toEqual(["APPROVED", "PAID"]);
    expect(statusEvents.rows[1].data).toMatchObject({
      event_title: "Full Flow Show",
      payout_amount_vnd: 570000,
      recipient_user_id: subjectOf(orgToken),
    });
    expect(JSON.stringify(statusEvents.rows)).not.toContain("reason");

    // Kiểm tra tổng quan sổ cái Admin
    const overview = await request(f.app.getHttpServer())
      .get("/v1/admin/finance/overview")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(overview.body.ledger).toMatchObject({
      provider_receivable_vnd: "0",
      platform_cash_vnd: "90000", // 60,000 VAT + 30,000 phí sàn
      unallocated_net_revenue_vnd: "0",
      vat_payable_total_vnd: "60000",
      platform_fee_revenue_vnd: "30000",
      organizer_payable_vnd: "0",
      organizer_clawback_vnd: "0",
    });
    expect(overview.body.platform_account.id).toBe(pAcc.body.id);

    // Kiểm tra chi tiết payout có đầy đủ 6 items (3 order x 2 category)
    const detail = await request(f.app.getHttpServer())
      .get(`/v1/organizer/payouts/${payoutId}`)
      .set("Authorization", `Bearer ${orgToken}`)
      .expect(200);
    expect(detail.body.items).toHaveLength(6);

    // Kiểm tra danh sách sự kiện Admin & lịch sử settlement
    const adminEvents = await request(f.app.getHttpServer())
      .get(`/v1/admin/finance/events?organizer_id=${ev.organizerId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(adminEvents.body.items[0]).toMatchObject({
      event_id: ev.eventId,
      paid_payout_vnd: "570000",
      unsettled_net_vnd: "0",
    });

    const settlements = await request(f.app.getHttpServer())
      .get("/v1/admin/finance/settlements")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(settlements.body.items[0].bank_reference).toBe("VNP-SETTLE-001");

    await assertAllLedgerBalanced();
  });

  it("REJECTED, ON_HOLD/release-hold, CANCELLED (PAYOUT_REVERSAL) và override trước hạn cho Admin", async () => {
    const ev = await seedEvent({ ended: false, title: "Upcoming Show" });
    const orgToken = await f.token(["ORGANIZER"], ev.organizerId);
    const adminToken = await f.token(["ADMIN"]);
    await confirmOrder(ev.eventId, ev.ticketClassId, 110000, 0);

    await request(f.app.getHttpServer())
      .put("/v1/organizer/payout-accounts/default")
      .set("Authorization", `Bearer ${orgToken}`)
      .send({
        bank_code: "ACB",
        bank_name: "ACB",
        account_holder_name: "UPCOMING ORG",
        account_number: "2233445566",
      })
      .expect(200);

    // Sự kiện chưa kết thúc -> Organizer bị 409 EVENT_NOT_ENDED
    const earlyOrg = await request(f.app.getHttpServer())
      .post(`/v1/organizer/events/${ev.eventId}/payouts`)
      .set("Authorization", `Bearer ${orgToken}`)
      .set("Idempotency-Key", `early-org-${ev.eventId}`)
      .send({})
      .expect(409);
    expect(earlyOrg.body.code).toBe("EVENT_NOT_ENDED");

    // Admin ép sớm thiếu note -> 400
    await request(f.app.getHttpServer())
      .post("/v1/admin/payouts")
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Idempotency-Key", `early-admin-nonote-${ev.eventId}`)
      .send({ event_id: ev.eventId, force_before_hold_end: true })
      .expect(400);

    // Admin ép sớm có note -> 201
    const p1 = await request(f.app.getHttpServer())
      .post("/v1/admin/payouts")
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Idempotency-Key", `early-admin-${ev.eventId}`)
      .send({ event_id: ev.eventId, force_before_hold_end: true, note: "Tạm ứng theo hợp đồng" })
      .expect(201);

    // Reject ở PENDING_APPROVAL -> nhả doanh thu, lập lại được
    const rej = await request(f.app.getHttpServer())
      .post(`/v1/admin/payouts/${p1.body.id}/reject`)
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Idempotency-Key", `rej-${p1.body.id}`)
      .send({ reason: "Sai chứng từ tạm ứng" })
      .expect(201);
    expect(rej.body.status).toBe("REJECTED");

    const p2 = await request(f.app.getHttpServer())
      .post("/v1/admin/payouts")
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Idempotency-Key", `early-admin-2-${ev.eventId}`)
      .send({ event_id: ev.eventId, force_before_hold_end: true, note: "Lập lại đợt 2" })
      .expect(201);

    // Hold -> release-hold ở PENDING_APPROVAL -> approve -> hold -> release-hold -> cancel (PAYOUT_REVERSAL)
    await request(f.app.getHttpServer())
      .post(`/v1/admin/payouts/${p2.body.id}/hold`)
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Idempotency-Key", `hold1-${p2.body.id}`)
      .send({ reason: "Kiểm tra bổ sung" })
      .expect(201);
    const rel1 = await request(f.app.getHttpServer())
      .post(`/v1/admin/payouts/${p2.body.id}/release-hold`)
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Idempotency-Key", `rel1-${p2.body.id}`)
      .send({})
      .expect(201);
    expect(rel1.body.status).toBe("PENDING_APPROVAL");

    await request(f.app.getHttpServer())
      .post(`/v1/admin/payouts/${p2.body.id}/approve`)
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Idempotency-Key", `app2-${p2.body.id}`)
      .send({})
      .expect(201);
    await request(f.app.getHttpServer())
      .post(`/v1/admin/payouts/${p2.body.id}/hold`)
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Idempotency-Key", `hold2-${p2.body.id}`)
      .send({ reason: "Kiểm tra lại" })
      .expect(201);
    const rel2 = await request(f.app.getHttpServer())
      .post(`/v1/admin/payouts/${p2.body.id}/release-hold`)
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Idempotency-Key", `rel2-${p2.body.id}`)
      .send({})
      .expect(201);
    expect(rel2.body.status).toBe("APPROVED");

    const cancelled = await request(f.app.getHttpServer())
      .post(`/v1/admin/payouts/${p2.body.id}/cancel`)
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Idempotency-Key", `cancel2-${p2.body.id}`)
      .send({ reason: "Hủy để đổi lịch" })
      .expect(201);
    expect(cancelled.body.status).toBe("CANCELLED");

    // Kiểm tra đã có đúng 1 PAYOUT_ACCRUAL và 1 PAYOUT_REVERSAL cho p2
    const { rows: txns } = await f.repo.pool.query(
      "SELECT kind FROM ledger_transactions WHERE order_id=$1 ORDER BY kind",
      [p2.body.id],
    );
    expect(txns.map((t) => t.kind)).toEqual(["PAYOUT_ACCRUAL", "PAYOUT_REVERSAL"]);

    // Doanh thu đã được nhả lại chưa gắn payout
    const { rows: revAfter } = await f.repo.pool.query(
      "SELECT count(*)::int AS cnt FROM revenue_records WHERE event_id=$1 AND payout_id IS NULL",
      [ev.eventId],
    );
    expect(revAfter[0].cnt).toBe(2); // TICKET + MERCH rows

    await assertAllLedgerBalanced();
  });

  it("hoàn tiền khi payout APPROVED tự đưa ON_HOLD; EventCancelled tự đưa ON_HOLD; hoàn tiền sau PAID tạo Clawback và tự cấn trừ kỳ sau + trả tay", async () => {
    const sharedOrg = randomUUID();
    const orgToken = await f.token(["ORGANIZER"], sharedOrg);
    const adminToken = await f.token(["ADMIN"]);

    await request(f.app.getHttpServer())
      .put("/v1/organizer/payout-accounts/default")
      .set("Authorization", `Bearer ${orgToken}`)
      .send({
        bank_code: "BIDV",
        bank_name: "BIDV",
        account_holder_name: "CLAWBACK TEST ORG",
        account_number: "314159265358",
      })
      .expect(200);

    // --- Kịch bản A: Refund đến khi payout đang APPROVED -> ON_HOLD -> buộc cancel ---
    const evA = await seedEvent({ organizerId: sharedOrg, title: "Hold On Refund" });
    const ordA1 = await confirmOrder(evA.eventId, evA.ticketClassId, 110000, 0);
    await confirmOrder(evA.eventId, evA.ticketClassId, 110000, 0);

    const pA = await request(f.app.getHttpServer())
      .post(`/v1/organizer/events/${evA.eventId}/payouts`)
      .set("Authorization", `Bearer ${orgToken}`)
      .set("Idempotency-Key", `pA-${evA.eventId}`)
      .send({})
      .expect(201);
    await request(f.app.getHttpServer())
      .post(`/v1/admin/payouts/${pA.body.id}/approve`)
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Idempotency-Key", `pA-app-${evA.eventId}`)
      .send({})
      .expect(201);

    // Hoàn tiền 1 trong 2 đơn
    await f.deliver(
      newMessage("RefundCompleted", {
        refund_id: randomUUID(),
        payment_id: ordA1.paymentId,
        order_id: ordA1.orderId,
        amount_vnd: 110000,
      }),
    );

    const pAHold = await request(f.app.getHttpServer())
      .get(`/v1/admin/payouts/${pA.body.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(pAHold.body.status).toBe("ON_HOLD");
    expect(pAHold.body.hold_reason).toContain("ORDER_REFUNDED");

    // Không cho release-hold vì chứa đơn đã hoàn
    const badRel = await request(f.app.getHttpServer())
      .post(`/v1/admin/payouts/${pA.body.id}/release-hold`)
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Idempotency-Key", `pA-rel-${evA.eventId}`)
      .send({})
      .expect(409);
    expect(badRel.body.code).toBe("PAYOUT_CONTAINS_REFUNDED_ORDERS");

    // Hủy payout A và tạo lại chỉ còn 1 đơn 100,000 net -> 95,000 organizer_share
    await request(f.app.getHttpServer())
      .post(`/v1/admin/payouts/${pA.body.id}/cancel`)
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Idempotency-Key", `pA-can-${evA.eventId}`)
      .send({ reason: "Có đơn hoàn tiền" })
      .expect(201);

    const pA2 = await request(f.app.getHttpServer())
      .post(`/v1/organizer/events/${evA.eventId}/payouts`)
      .set("Authorization", `Bearer ${orgToken}`)
      .set("Idempotency-Key", `pA2-${evA.eventId}`)
      .send({})
      .expect(201);
    expect(pA2.body.net_vnd).toBe("100000");
    expect(pA2.body.payout_amount_vnd).toBe("95000");

    // EventCancelled tự đưa pA2 sang ON_HOLD và chặn tạo payout mới
    await f.deliver(
      newMessage(
        "EventCancelled",
        {
          event_id: evA.eventId,
          organizer_id: sharedOrg,
          reason: "Weather",
          event_version: 2,
        },
        { version: 2 },
      ),
    );
    const pA2Held = await request(f.app.getHttpServer())
      .get(`/v1/admin/payouts/${pA2.body.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(pA2Held.body.status).toBe("ON_HOLD");
    expect(pA2Held.body.hold_reason).toContain("EVENT_CANCELLED");

    // --- Kịch bản B: Refund đến SAU khi payout đã PAID -> tạo Clawback -> tự cấn trừ kỳ sau ---
    const evB1 = await seedEvent({ organizerId: sharedOrg, title: "Paid Then Refunded" });
    const ordB1 = await confirmOrder(evB1.eventId, evB1.ticketClassId, 220000, 0); // net 200k, fee 10k, org 190k
    const pB1 = await request(f.app.getHttpServer())
      .post(`/v1/organizer/events/${evB1.eventId}/payouts`)
      .set("Authorization", `Bearer ${orgToken}`)
      .set("Idempotency-Key", `pB1-${evB1.eventId}`)
      .send({})
      .expect(201);
    await request(f.app.getHttpServer())
      .post(`/v1/admin/payouts/${pB1.body.id}/approve`)
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Idempotency-Key", `pB1-app-${evB1.eventId}`)
      .send({})
      .expect(201);
    await request(f.app.getHttpServer())
      .post("/v1/admin/finance/settlements")
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Idempotency-Key", `settle-B1-${evB1.eventId}`)
      .send({
        provider: "VNPAY",
        amount_vnd: "220000",
        bank_reference: `VNP-B1-${evB1.eventId.slice(0, 8)}`,
        period_end: "2026-10-05T00:00:00.000Z",
      })
      .expect(201);
    await request(f.app.getHttpServer())
      .post(`/v1/admin/payouts/${pB1.body.id}/pay`)
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Idempotency-Key", `pB1-pay-${evB1.eventId}`)
      .send({ transfer_mode: "DEMO_SIMULATED" })
      .expect(201);

    // Hoàn tiền muộn đơn của evB1 sau khi đã PAID -> phát sinh clawback 190,000 VND
    await f.deliver(
      newMessage("RefundCompleted", {
        refund_id: randomUUID(),
        payment_id: ordB1.paymentId,
        order_id: ordB1.orderId,
        amount_vnd: 220000,
      }),
    );

    const orgClawbacks = await request(f.app.getHttpServer())
      .get("/v1/organizer/clawbacks")
      .set("Authorization", `Bearer ${orgToken}`)
      .expect(200);
    expect(orgClawbacks.body.items).toHaveLength(1);
    const cb = orgClawbacks.body.items[0];
    expect(cb).toMatchObject({
      order_id: ordB1.orderId,
      amount_vnd: "190000",
      settled_vnd: "0",
      reserved_vnd: "0",
      available_to_settle_vnd: "190000",
      platform_fee_reversed_vnd: "10000",
      status: "OPEN",
    });

    // Admin ghi nhận Organizer chuyển trả tay một phần (50,000 VND) -> còn lại 140,000 VND
    const manualPart = await request(f.app.getHttpServer())
      .post(`/v1/admin/finance/clawbacks/${cb.id}/settle`)
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Idempotency-Key", `cb-manual-${cb.id}`)
      .send({ amount_vnd: "50000", bank_reference: `CB-REF-${cb.id.slice(0, 8)}` })
      .expect(201);
    expect(manualPart.body).toMatchObject({
      status: "PARTIALLY_SETTLED",
      settled_vnd: "50000",
      available_to_settle_vnd: "140000",
    });

    // Sự kiện mới evB2 cùng Organizer có net 300,000 -> fee 15,000 -> share 285,000 -> tự trừ 140,000 clawback -> còn nhận 145,000
    const evB2 = await seedEvent({ organizerId: sharedOrg, title: "Next Event Offset" });
    await confirmOrder(evB2.eventId, evB2.ticketClassId, 330000, 0);

    const pB2 = await request(f.app.getHttpServer())
      .post(`/v1/organizer/events/${evB2.eventId}/payouts`)
      .set("Authorization", `Bearer ${orgToken}`)
      .set("Idempotency-Key", `pB2-${evB2.eventId}`)
      .send({})
      .expect(201);
    expect(pB2.body).toMatchObject({
      organizer_share_vnd: "285000",
      clawback_deducted_vnd: "140000",
      payout_amount_vnd: "145000",
    });

    // Thử Reject pB2 -> reserved_vnd quay về 0, available quay lại 140,000
    await request(f.app.getHttpServer())
      .post(`/v1/admin/payouts/${pB2.body.id}/reject`)
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Idempotency-Key", `pB2-rej-${evB2.eventId}`)
      .send({ reason: "Thử nhả cấn trừ" })
      .expect(201);
    const cbAfterRej = await request(f.app.getHttpServer())
      .get(`/v1/admin/finance/clawbacks?organizer_id=${sharedOrg}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(cbAfterRej.body.items[0]).toMatchObject({
      reserved_vnd: "0",
      available_to_settle_vnd: "140000",
      status: "PARTIALLY_SETTLED",
    });

    // Tạo lại pB3 -> duyệt -> đối soát tiền -> chi trả -> clawback về SETTLED
    const pB3 = await request(f.app.getHttpServer())
      .post(`/v1/organizer/events/${evB2.eventId}/payouts`)
      .set("Authorization", `Bearer ${orgToken}`)
      .set("Idempotency-Key", `pB3-${evB2.eventId}`)
      .send({})
      .expect(201);
    await request(f.app.getHttpServer())
      .post(`/v1/admin/payouts/${pB3.body.id}/approve`)
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Idempotency-Key", `pB3-app-${evB2.eventId}`)
      .send({})
      .expect(201);
    await request(f.app.getHttpServer())
      .post("/v1/admin/finance/settlements")
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Idempotency-Key", `settle-B2-${evB2.eventId}`)
      .send({
        provider: "VNPAY",
        amount_vnd: "110000",
        bank_reference: `VNP-B2-${evB2.eventId.slice(0, 8)}`,
        period_end: "2026-10-06T00:00:00.000Z",
      })
      .expect(201);
    await request(f.app.getHttpServer())
      .post(`/v1/admin/payouts/${pB3.body.id}/pay`)
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Idempotency-Key", `pB3-pay-${evB2.eventId}`)
      .send({ transfer_mode: "DEMO_SIMULATED" })
      .expect(201);

    const cbSettled = await request(f.app.getHttpServer())
      .get(`/v1/admin/finance/clawbacks?organizer_id=${sharedOrg}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(cbSettled.body.items[0]).toMatchObject({
      status: "SETTLED",
      settled_vnd: "190000",
      reserved_vnd: "0",
      outstanding_vnd: "0",
    });

    const overviewFinal = await request(f.app.getHttpServer())
      .get("/v1/admin/finance/overview")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(overviewFinal.body.ledger.organizer_clawback_vnd).toBe("0");

    await assertAllLedgerBalanced();
  });
});
