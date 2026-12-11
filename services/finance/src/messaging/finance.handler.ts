import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { EventMessage, newMessage } from "@ticketing/event-contracts";
import { OutboxService, ParsedMessage, PermanentError, SqlExecutor } from "@ticketing/outbox-inbox";
import { ENV } from "../app.tokens";
import { Env } from "../config/env.schema";
import { ResalePayoutsService } from "../modules/resale-payouts/resale-payouts.service";
import { AuditService } from "../modules/audit/audit.service";
import { digest } from "../modules/audit/canonical";
import {
  PaymentProvider,
  postLedgerTransaction,
  providerOfPayment,
} from "../modules/ledger/ledger.helper";
import { splitVat } from "../modules/ledger/vat";

type Item = EventMessage<"OrderConfirmed">["data"]["items"][number] & { ticket_class_id?: string };
interface Revenue {
  id: string;
  organizer_id: string;
  category: "TICKET" | "MERCH";
  event_id: string;
  gross_vnd: string;
  net_vnd: string;
  vat_vnd: string;
  items: Item[];
  payout_id: string | null;
  reversed_at: Date | null;
}

@Injectable()
export class FinanceHandler {
  private readonly outbox = new OutboxService();
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly audit: AuditService,
    private readonly resalePayouts: ResalePayoutsService,
  ) {}

  async handle(exec: SqlExecutor, message: ParsedMessage): Promise<void> {
    if (message.type === "AuditRecorded") return this.audit.append(exec, message);
    if (message.type === "ResaleEscrowReleased") return this.resalePayouts.accrue(exec, message);
    if (message.type === "ResaleOrderAwaitingPayment") {
      // ADR-0033: nhớ đơn resale thuộc sự kiện nào để payout hiển thị tên sự kiện. Bản gửi lại không đổi gì.
      await exec.query(
        `INSERT INTO resale_order_events (resale_order_id, listing_id, event_id)
        VALUES ($1::uuid, $2::uuid, $3::uuid) ON CONFLICT (resale_order_id) DO NOTHING RETURNING resale_order_id`,
        [message.data.resale_order_id, message.data.listing_id, message.data.event_id],
      );
      return;
    }
    if (message.type === "PaymentSucceeded") {
      // ADR-0030: nhớ cổng của từng payment để PROVIDER_RECEIVABLE được ghi đúng cổng. Bản gửi lại không đổi gì.
      await exec.query(
        `INSERT INTO payment_providers (payment_id, provider, amount_vnd)
        VALUES ($1::uuid, $2, $3::bigint) ON CONFLICT (payment_id) DO NOTHING RETURNING payment_id`,
        [message.data.payment_id, message.data.provider, message.data.amount_vnd],
      );
      return;
    }
    if (message.type === "EventApproved" || message.type === "EventUpdated") {
      const d = message.data;
      if (!("title" in d)) {
        // v1 update không đủ snapshot: không ghi đè tenant/title/phiên bản snapshot đã biết.
        const rows = await exec.query(
          "SELECT id FROM events_ref WHERE event_id=$1::uuid AND organizer_id=$2::uuid",
          [d.event_id, d.organizer_id],
        );
        if (!rows.length) throw new Error("EventApproved snapshot is not available");
        return;
      }
      const seatVersion = "seat_map_version" in d ? d.seat_map_version : 0;
      await exec.query(
        `INSERT INTO events_ref (
          id, event_id, organizer_id, title, start_at, end_at, status,
          event_version, seat_map_version, pricing_ready, ticket_classes
        )
        VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::timestamptz, $6::timestamptz, 'APPROVED', $7, $8, $9, $10::jsonb)
        ON CONFLICT (event_id) DO UPDATE SET
          organizer_id=EXCLUDED.organizer_id,
          title=EXCLUDED.title,
          start_at=EXCLUDED.start_at,
          end_at=EXCLUDED.end_at,
          event_version=EXCLUDED.event_version,
          seat_map_version=EXCLUDED.seat_map_version,
          pricing_ready=CASE WHEN events_ref.seat_map_version=EXCLUDED.seat_map_version THEN events_ref.pricing_ready ELSE EXCLUDED.pricing_ready END,
          ticket_classes=EXCLUDED.ticket_classes,
          updated_at=now(),
          version=events_ref.version+1
        WHERE events_ref.event_version < EXCLUDED.event_version RETURNING id`,
        [
          randomUUID(),
          d.event_id,
          d.organizer_id,
          d.title,
          d.start_at,
          d.end_at,
          d.event_version,
          seatVersion,
          !d.ticket_classes.some((c) => c.kind === "SEATED"),
          JSON.stringify(d.ticket_classes),
        ],
      );
      return;
    }

    if (message.type === "EventCancelled") {
      await this.handleEventCancelled(exec, message);
      return;
    }

    if (message.type !== "OrderConfirmed" && message.type !== "RefundCompleted") return;
    const d = message.data;

    if (message.type === "OrderConfirmed") {
      // Cùng order qua hai topic: serialize cả confirm/refund và các message_id khác nhau.
      await exec.query("SELECT pg_advisory_xact_lock(hashtextextended($1,402))", [d.order_id]);
      await this.confirm(exec, message);
      const pending = await exec.query<{ message: EventMessage<"RefundCompleted"> }>(
        "SELECT message FROM pending_refunds WHERE order_id=$1::uuid ORDER BY created_at,id",
        [d.order_id],
      );
      for (const row of pending) await this.refund(exec, row.message, false);
      await exec.query("DELETE FROM pending_refunds WHERE order_id=$1::uuid RETURNING id", [
        d.order_id,
      ]);
      return;
    }

    // RefundCompleted: theo thứ tự khóa ADR-0022 (organizer -> event -> order) để không deadlock với PayoutService.
    const [existingRev] = await exec.query<{ organizer_id: string; event_id: string }>(
      "SELECT organizer_id, event_id FROM revenue_records WHERE order_id=$1::uuid LIMIT 1",
      [d.order_id],
    );
    const lockedOrgEvent = Boolean(existingRev);
    if (existingRev) {
      await exec.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 406))", [
        `finance:org:${existingRev.organizer_id.toLowerCase()}`,
      ]);
      await exec.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 406))", [
        `finance:evt:${existingRev.event_id.toLowerCase()}`,
      ]);
    }
    await exec.query("SELECT pg_advisory_xact_lock(hashtextextended($1,402))", [d.order_id]);

    const order = await exec.query("SELECT id FROM finance_orders WHERE id=$1::uuid", [d.order_id]);
    if (!order.length) {
      const refund = message.data;
      const existing = await exec.query<{ message: unknown }>(
        "SELECT message FROM pending_refunds WHERE id=$1::uuid",
        [refund.refund_id],
      );
      if (
        existing.length &&
        digest((existing[0].message as EventMessage<"RefundCompleted">).data) !== digest(refund)
      )
        throw new PermanentError("Conflicting refund payload");
      await exec.query(
        `INSERT INTO pending_refunds (id,order_id,payment_id,amount_vnd,message)
        VALUES ($1::uuid,$2::uuid,$3::uuid,$4::bigint,$5::jsonb) ON CONFLICT DO NOTHING RETURNING id`,
        [
          refund.refund_id,
          refund.order_id,
          refund.payment_id,
          refund.amount_vnd,
          JSON.stringify(message),
        ],
      );
    } else {
      await this.refund(exec, message, lockedOrgEvent);
    }
  }

  private async handleEventCancelled(
    exec: SqlExecutor,
    message: EventMessage<"EventCancelled">,
  ): Promise<void> {
    const d = message.data;
    await exec.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 406))", [
      `finance:org:${d.organizer_id.toLowerCase()}`,
    ]);
    await exec.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 406))", [
      `finance:evt:${d.event_id.toLowerCase()}`,
    ]);
    const [existing] = await exec.query<{ organizer_id: string; event_version: number }>(
      "SELECT organizer_id, event_version FROM events_ref WHERE event_id=$1::uuid FOR UPDATE",
      [d.event_id],
    );
    if (!existing) return;
    if (existing.organizer_id.toLowerCase() !== d.organizer_id.toLowerCase()) {
      throw new PermanentError("EventCancelled organizer mismatch");
    }
    const incomingVersion = "event_version" in d ? d.event_version : existing.event_version;
    if ("event_version" in d && incomingVersion < existing.event_version) return;

    await exec.query(
      `UPDATE events_ref
      SET status='CANCELLED', cancelled_at=COALESCE(cancelled_at, now()),
          event_version=GREATEST(event_version, $2), updated_at=now(), version=version+1
      WHERE event_id=$1::uuid RETURNING id`,
      [d.event_id, incomingVersion],
    );

    const heldPayouts = await exec.query<{ id: string; status: string }>(
      `UPDATE payouts
      SET status='ON_HOLD', hold_reason=$2, updated_at=now(), version=version+1
      WHERE event_id=$1::uuid AND status IN ('PENDING_APPROVAL','APPROVED')
      RETURNING id, status`,
      [d.event_id, `EVENT_CANCELLED:${d.reason}`],
    );
    for (const p of heldPayouts) {
      await this.outbox.add(
        exec,
        newMessage(
          "AuditRecorded",
          {
            actor_id: null,
            action: "PAYOUT_HELD_BY_EVENT_CANCEL",
            resource_type: "payout",
            resource_id: p.id,
            after_state: { status: "ON_HOLD", event_id: d.event_id, reason: d.reason },
          },
          { trace_id: message.trace_id, tenant_id: d.organizer_id },
        ),
        p.id,
      );
    }
  }

  private async confirm(exec: SqlExecutor, message: EventMessage<"OrderConfirmed">) {
    const d = message.data;
    const prior = await exec.query<{ fingerprint: string }>(
      "SELECT fingerprint FROM finance_orders WHERE id=$1::uuid",
      [d.order_id],
    );
    if (prior.length) {
      if (prior[0].fingerprint !== digest(d))
        throw new PermanentError("Conflicting OrderConfirmed");
      return;
    }
    const [event] = await exec.query<{
      organizer_id: string;
      seat_map_version: number;
      pricing_ready: boolean;
      ticket_classes: { id: string }[];
    }>(
      "SELECT organizer_id,seat_map_version,pricing_ready,ticket_classes FROM events_ref WHERE event_id=$1::uuid FOR SHARE",
      [d.event_id],
    );
    if (!event) throw new Error("Event snapshot is not available");
    const items: Item[] = d.items.map((i) => ({ ...i }));
    for (const item of items) {
      if (item.item_type === "MERCH") continue;
      if (item.item_type === "TICKET_GA") item.ticket_class_id = item.ref_id;
      else {
        if (!event.pricing_ready) throw new Error("Seat mapping is not ready");
        const [seat] = await exec.query<{ ticket_class_id: string }>(
          "SELECT ticket_class_id FROM seat_classes WHERE event_id=$1::uuid AND seat_id=$2::uuid AND seat_map_version=$3",
          [d.event_id, item.ref_id, event.seat_map_version],
        );
        if (!seat) throw new Error("Seat class is not available");
        item.ticket_class_id = seat.ticket_class_id;
      }
      if (!event.ticket_classes.some((c) => c.id === item.ticket_class_id))
        throw new PermanentError("Unknown ticket class");
      if (!Number.isSafeInteger(item.quantity * item.unit_price_vnd))
        throw new PermanentError("Unsafe item amount");
    }
    const provider = await providerOfPayment(exec, d.payment_id);
    // PaymentSucceeded và OrderConfirmed đi hai topic khác nhau; nếu cổng chưa về thì thử lại thay vì ghi sai cổng.
    if (!provider) throw new Error("Payment provider is not available yet");
    const txn = randomUUID();
    await exec.query(
      "INSERT INTO finance_orders (id,event_id,payment_id,fingerprint) VALUES ($1::uuid,$2::uuid,$3::uuid,$4) RETURNING id",
      [d.order_id, d.event_id, d.payment_id, digest(d)],
    );
    await exec.query(
      "INSERT INTO ledger_transactions (id,order_id,kind) VALUES ($1::uuid,$2::uuid,'SALE') RETURNING id",
      [txn, d.order_id],
    );
    const total = splitVat(d.total_amount_vnd, 0).gross;
    await this.entry(exec, txn, "PROVIDER_RECEIVABLE", total, 0n, d.order_id, provider);
    for (const category of ["TICKET", "MERCH"] as const) {
      const rate = category === "TICKET" ? this.env.VAT_RATE_TICKET : this.env.VAT_RATE_MERCH;
      const amounts = splitVat(
        category === "TICKET" ? d.ticket_amount_vnd : d.merch_amount_vnd,
        rate,
      );
      const selected = items.filter((i) => (i.item_type === "MERCH") === (category === "MERCH"));
      await exec.query(
        `INSERT INTO revenue_records (id,order_id,organizer_id,event_id,category,gross_vnd,net_vnd,vat_rate,vat_vnd,items)
        VALUES ($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,$6::bigint,$7::bigint,$8,$9::bigint,$10::jsonb) RETURNING id`,
        [
          randomUUID(),
          d.order_id,
          event.organizer_id,
          d.event_id,
          category,
          amounts.gross.toString(),
          amounts.net.toString(),
          rate,
          amounts.vat.toString(),
          JSON.stringify(selected),
        ],
      );
      await this.entry(exec, txn, `REVENUE_${category}`, 0n, amounts.net, d.order_id);
      await this.entry(exec, txn, `VAT_PAYABLE_${category}`, 0n, amounts.vat, d.order_id);
      await this.stats(exec, d.event_id, category, amounts, selected, 1);
    }
  }

  private async refund(
    exec: SqlExecutor,
    message: EventMessage<"RefundCompleted">,
    lockedOrgEvent: boolean,
  ) {
    const d = message.data;
    const rows = await exec.query<Revenue>(
      "SELECT * FROM revenue_records WHERE order_id=$1::uuid ORDER BY CASE category WHEN 'TICKET' THEN 0 ELSE 1 END FOR UPDATE",
      [d.order_id],
    );
    const payoutIdPrecheck = rows.find((r) => r.payout_id !== null)?.payout_id ?? null;
    if (payoutIdPrecheck && !lockedOrgEvent) {
      throw new Error("Concurrent payout attached during refund; retry with org/event lock");
    }
    const [order] = await exec.query<{ payment_id: string }>(
      "SELECT payment_id FROM finance_orders WHERE id=$1::uuid",
      [d.order_id],
    );
    const total = rows.reduce((a, r) => a + BigInt(r.gross_vnd), 0n);
    if (
      !Number.isSafeInteger(d.amount_vnd) ||
      total !== BigInt(d.amount_vnd) ||
      order.payment_id !== d.payment_id
    ) {
      // Bản ghi truy vấn được (GET /v1/admin/finance/discrepancies); không tự đảo bút toán. Gửi lại cùng refund thì không thêm.
      await exec.query(
        `INSERT INTO finance_discrepancies
          (id, kind, dedupe_key, resource_type, resource_id, expected_vnd, received_vnd, details)
        VALUES ($1::uuid, 'REFUND_AMOUNT_MISMATCH', $2, 'order', $3::uuid, $4::bigint, $5::bigint, $6::jsonb)
        ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`,
        [
          randomUUID(),
          `REFUND_AMOUNT_MISMATCH:${d.refund_id}`,
          d.order_id,
          total.toString(),
          Number.isSafeInteger(d.amount_vnd) ? String(d.amount_vnd) : null,
          JSON.stringify({
            refund_id: d.refund_id,
            payment_id: d.payment_id,
            expected_payment_id: order.payment_id,
            payment_matches: order.payment_id === d.payment_id,
          }),
        ],
      );
      await this.outbox.add(
        exec,
        newMessage(
          "AuditRecorded",
          {
            actor_id: null,
            action: "REFUND_AMOUNT_MISMATCH",
            resource_type: "order",
            resource_id: d.order_id,
            after_state: {
              refund_id: d.refund_id,
              expected_vnd: total.toString(),
              received_vnd: String(d.amount_vnd),
              payment_matches: order.payment_id === d.payment_id,
            },
          },
          { trace_id: message.trace_id },
        ),
        d.order_id,
      );
      return;
    }
    if (rows.every((r) => r.reversed_at !== null)) return;
    const txn = randomUUID();
    await exec.query(
      "INSERT INTO ledger_transactions (id,order_id,kind) VALUES ($1::uuid,$2::uuid,'REFUND') RETURNING id",
      [txn, d.order_id],
    );
    // Hoàn tiền trả về đúng cổng đã thu; đơn cũ không có bản ghi cổng thì giữ ở phần chưa phân bổ (null).
    const refundProvider = await providerOfPayment(exec, order.payment_id);
    await this.entry(exec, txn, "PROVIDER_RECEIVABLE", 0n, total, d.order_id, refundProvider);
    for (const row of rows) {
      const amounts = {
        gross: BigInt(row.gross_vnd),
        net: BigInt(row.net_vnd),
        vat: BigInt(row.vat_vnd),
      };
      await this.entry(exec, txn, `REVENUE_${row.category}`, amounts.net, 0n, d.order_id);
      await this.entry(exec, txn, `VAT_PAYABLE_${row.category}`, amounts.vat, 0n, d.order_id);
      await this.stats(exec, row.event_id, row.category, amounts, row.items, -1);
    }
    await exec.query(
      "UPDATE revenue_records SET reversed_at=now(),updated_at=now(),version=version+1 WHERE order_id=$1::uuid AND reversed_at IS NULL RETURNING id",
      [d.order_id],
    );

    // T-406: xử lý đơn đã gắn vào một đợt payout.
    const payoutId = rows.find((r) => r.payout_id !== null)?.payout_id ?? null;
    if (!payoutId) return;

    const [payout] = await exec.query<{
      id: string;
      organizer_id: string;
      event_id: string;
      event_title: string | null;
      requested_by: string;
      payout_amount_vnd: string;
      status: string;
      version: number;
    }>(
      "SELECT id, organizer_id, event_id, event_title, requested_by, payout_amount_vnd::text, status, version FROM payouts WHERE id=$1::uuid FOR UPDATE",
      [payoutId],
    );
    if (!payout) return;

    if (payout.status === "PENDING_APPROVAL" || payout.status === "APPROVED") {
      await exec.query(
        `UPDATE payouts
        SET status='ON_HOLD', hold_reason=$2, updated_at=now(), version=version+1
        WHERE id=$1::uuid AND version=$3 RETURNING id`,
        [payout.id, `ORDER_REFUNDED:${d.order_id}`, payout.version],
      );
      await this.outbox.add(
        exec,
        newMessage(
          "AuditRecorded",
          {
            actor_id: null,
            action: "PAYOUT_HELD_BY_REFUND",
            resource_type: "payout",
            resource_id: payout.id,
            before_state: { status: payout.status },
            after_state: { status: "ON_HOLD", order_id: d.order_id, refund_id: d.refund_id },
          },
          { trace_id: message.trace_id, tenant_id: payout.organizer_id },
        ),
        payout.id,
      );
      await this.outbox.add(
        exec,
        newMessage(
          "OrganizerPayoutStatusChanged",
          {
            transition_id: randomUUID(),
            transition: "HELD",
            payout_id: payout.id,
            organizer_id: payout.organizer_id,
            event_id: payout.event_id,
            event_title: payout.event_title,
            recipient_user_id: payout.requested_by,
            payout_amount_vnd: Number(payout.payout_amount_vnd),
          },
          { trace_id: message.trace_id, tenant_id: payout.organizer_id },
        ),
        payout.id,
      );
      return;
    }

    if (payout.status === "PAID") {
      const items = await exec.query<{
        category: "TICKET" | "MERCH";
        net_vnd: string;
        platform_fee_vnd: string;
        organizer_share_vnd: string;
      }>(
        `SELECT category, net_vnd::text, platform_fee_vnd::text, organizer_share_vnd::text
        FROM payout_items
        WHERE payout_id=$1::uuid AND order_id=$2::uuid`,
        [payout.id, d.order_id],
      );
      let ticketNet = 0n;
      let merchNet = 0n;
      let feeReversed = 0n;
      let organizerClawback = 0n;
      for (const item of items) {
        const net = BigInt(item.net_vnd);
        if (item.category === "TICKET") ticketNet += net;
        else merchNet += net;
        feeReversed += BigInt(item.platform_fee_vnd);
        organizerClawback += BigInt(item.organizer_share_vnd);
      }
      if (ticketNet + merchNet > 0n) {
        await postLedgerTransaction(exec, {
          referenceId: d.order_id,
          kind: "CLAWBACK",
          refType: "CLAWBACK",
          entries: [
            { account: "PLATFORM_FEE_REVENUE", debitVnd: feeReversed },
            { account: "ORGANIZER_CLAWBACK", debitVnd: organizerClawback },
            { account: "REVENUE_TICKET", creditVnd: ticketNet },
            { account: "REVENUE_MERCH", creditVnd: merchNet },
          ],
        });
      }
      if (organizerClawback > 0n) {
        const clawbackId = randomUUID();
        const inserted = await exec.query<{ id: string }>(
          `INSERT INTO organizer_clawbacks (
            id, organizer_id, event_id, order_id, payout_id, refund_id,
            amount_vnd, settled_vnd, reserved_vnd, platform_fee_reversed_vnd, status
          ) VALUES (
            $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::uuid,
            $7::bigint, 0, 0, $8::bigint, 'OPEN'
          ) ON CONFLICT (order_id) DO NOTHING RETURNING id`,
          [
            clawbackId,
            payout.organizer_id,
            payout.event_id,
            d.order_id,
            payout.id,
            d.refund_id,
            organizerClawback.toString(),
            feeReversed.toString(),
          ],
        );
        if (inserted.length) {
          await this.outbox.add(
            exec,
            newMessage(
              "AuditRecorded",
              {
                actor_id: null,
                action: "ORGANIZER_CLAWBACK_CREATED",
                resource_type: "organizer_clawback",
                resource_id: clawbackId,
                after_state: {
                  organizer_id: payout.organizer_id,
                  event_id: payout.event_id,
                  order_id: d.order_id,
                  payout_id: payout.id,
                  refund_id: d.refund_id,
                  amount_vnd: organizerClawback.toString(),
                  platform_fee_reversed_vnd: feeReversed.toString(),
                },
              },
              { trace_id: message.trace_id, tenant_id: payout.organizer_id },
            ),
            clawbackId,
          );
          await this.outbox.add(
            exec,
            newMessage(
              "OrganizerClawbackCreated",
              {
                clawback_id: clawbackId,
                payout_id: payout.id,
                organizer_id: payout.organizer_id,
                event_id: payout.event_id,
                event_title: payout.event_title,
                recipient_user_id: payout.requested_by,
                amount_vnd: Number(organizerClawback),
              },
              { trace_id: message.trace_id, tenant_id: payout.organizer_id },
            ),
            payout.id,
          );
        }
      }
    }
  }

  private async entry(
    exec: SqlExecutor,
    txn: string,
    account: string,
    debit: bigint,
    credit: bigint,
    order: string,
    provider: PaymentProvider | null = null,
  ) {
    await exec.query(
      `INSERT INTO ledger_entries (id,txn_id,account,debit_vnd,credit_vnd,ref_type,ref_id,provider)
      VALUES ($1::uuid,$2::uuid,$3,$4::bigint,$5::bigint,'ORDER',$6::uuid,$7) RETURNING id`,
      [randomUUID(), txn, account, debit.toString(), credit.toString(), order, provider],
    );
  }

  private async stats(
    exec: SqlExecutor,
    event: string,
    category: string,
    amounts: { gross: bigint; net: bigint; vat: bigint },
    items: Item[],
    sign: number,
  ) {
    if (sign < 0) {
      const revenue = await exec.query(
        `UPDATE event_revenue_stats SET gross_vnd=gross_vnd-$3::bigint,
        net_vnd=net_vnd-$4::bigint,vat_vnd=vat_vnd-$5::bigint,updated_at=now(),version=version+1
        WHERE event_id=$1::uuid AND category=$2 RETURNING id`,
        [event, category, amounts.gross.toString(), amounts.net.toString(), amounts.vat.toString()],
      );
      if (revenue.length !== 1) throw new Error("Revenue stats missing during refund");
      for (const item of [...items].sort((a, b) =>
        (a.ticket_class_id ?? "").localeCompare(b.ticket_class_id ?? ""),
      )) {
        if (!item.ticket_class_id) continue;
        const sale = await exec.query(
          `UPDATE event_sales_stats SET sold=sold-$3,revenue_vnd=revenue_vnd-$4::bigint,
          updated_at=now(),version=version+1 WHERE event_id=$1::uuid AND ticket_class_id=$2::uuid RETURNING id`,
          [
            event,
            item.ticket_class_id,
            item.quantity,
            (BigInt(item.unit_price_vnd) * BigInt(item.quantity)).toString(),
          ],
        );
        if (sale.length !== 1) throw new Error("Sales stats missing during refund");
      }
      return;
    }
    await exec.query(
      `INSERT INTO event_revenue_stats (id,event_id,category,gross_vnd,net_vnd,vat_vnd)
      VALUES ($1::uuid,$2::uuid,$3,$4::bigint,$5::bigint,$6::bigint) ON CONFLICT (event_id,category) DO UPDATE SET
      gross_vnd=event_revenue_stats.gross_vnd+EXCLUDED.gross_vnd,net_vnd=event_revenue_stats.net_vnd+EXCLUDED.net_vnd,
      vat_vnd=event_revenue_stats.vat_vnd+EXCLUDED.vat_vnd,updated_at=now(),version=event_revenue_stats.version+1 RETURNING id`,
      [
        randomUUID(),
        event,
        category,
        (amounts.gross * BigInt(sign)).toString(),
        (amounts.net * BigInt(sign)).toString(),
        (amounts.vat * BigInt(sign)).toString(),
      ],
    );
    for (const i of [...items].sort((a, b) =>
      (a.ticket_class_id ?? "").localeCompare(b.ticket_class_id ?? ""),
    )) {
      if (!i.ticket_class_id) continue;
      await exec.query(
        `INSERT INTO event_sales_stats (id,event_id,ticket_class_id,sold,revenue_vnd)
        VALUES ($1::uuid,$2::uuid,$3::uuid,$4,$5::bigint) ON CONFLICT (event_id,ticket_class_id) DO UPDATE SET
        sold=event_sales_stats.sold+EXCLUDED.sold,revenue_vnd=event_sales_stats.revenue_vnd+EXCLUDED.revenue_vnd,
        updated_at=now(),version=event_sales_stats.version+1 RETURNING id`,
        [
          randomUUID(),
          event,
          i.ticket_class_id,
          i.quantity * sign,
          (BigInt(i.unit_price_vnd) * BigInt(i.quantity) * BigInt(sign)).toString(),
        ],
      );
    }
  }
}
