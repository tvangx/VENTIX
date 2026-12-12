import { BeforeApplicationShutdown, Inject, Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { uuidv7 } from "uuidv7";
import { z } from "zod";
import { AuthUser } from "@ticketing/auth-guard";
import { Logger, ProblemException } from "@ticketing/common";
import { newMessage } from "@ticketing/event-contracts";
import { OutboxService } from "@ticketing/outbox-inbox";
import { ENV, LOGGER } from "../../app.tokens";
import { Env } from "../../config/env.schema";
import { MetricsService } from "../../metrics/metrics";
import { GatewayPaymentState } from "../payments/payment-adapter";
import { PaymentService } from "../payments/payment.service";
import { PaymentRepository, PaymentTransaction } from "../payments/payment.repository";

export type RunTrigger = "SCHEDULED" | "MANUAL";
export type DiscrepancyKind =
  "STATUS_MISMATCH" | "AMOUNT_MISMATCH" | "NOT_FOUND_AT_GATEWAY" | "GATEWAY_ATTENTION";
export interface RunSummary {
  id: string;
  scanned: number;
  matched: number;
  mismatched: number;
  applied: number;
  errored: number;
}
interface Candidate {
  id: string;
  provider: "VNPAY" | "MOCK";
  amount_vnd: string;
  status: string;
  redirect_url: string;
  /** Đã quá `expires_at` + ân hạn (đồng hồ DB), tính trước khi hỏi cổng. */
  past_grace: boolean;
  mock_data: unknown;
}
export interface RunHandle {
  id: string;
  done: Promise<RunSummary | undefined>;
}
type View = Record<string, unknown>;

/** Khóa advisory cố định: chỉ một instance chạy đối soát tại một thời điểm. */
const LOCK_KEY = "payment-reconciliation";
const runColumns = `id,trigger,status,run_at,finished_at,scanned,matched,mismatched,applied,errored,requested_by`;
/** Phát hiện lại cùng (payment, kind) chỉ cập nhật dòng cũ. */
const insertDiscrepancy = `INSERT INTO payment_reconciliation_discrepancies(id,run_id,payment_id,kind,resolution,local_status,gateway_status,local_amount_vnd,gateway_amount_vnd,detail)
  VALUES($1::uuid,$2::uuid,$3::uuid,$4,$5,$6,$7,$8,$9,$10::jsonb)
  ON CONFLICT(payment_id,kind) DO UPDATE SET seen_count=payment_reconciliation_discrepancies.seen_count+1,last_seen_at=now()`;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

@Injectable()
export class ReconciliationService implements BeforeApplicationShutdown {
  private readonly inflight = new Set<Promise<unknown>>();
  constructor(
    private readonly repo: PaymentRepository,
    private readonly payments: PaymentService,
    private readonly metrics: MetricsService,
    @Inject(ENV) private readonly env: Env,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}
  async beforeApplicationShutdown(): Promise<void> {
    await Promise.allSettled([...this.inflight]);
  }

  /**
   * Giành khóa leader rồi ghi dòng reconciliation_runs; trả null nếu instance khác đang chạy.
   * `done` chạy nền, không bao giờ reject.
   */
  async start(
    trigger: RunTrigger,
    requestedBy: string | null,
    trace: string,
  ): Promise<RunHandle | null> {
    const client = await this.repo.pool.connect();
    let locked = false;
    try {
      const { rows } = await client.query<{ ok: boolean }>(
        "SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS ok",
        [LOCK_KEY],
      );
      locked = rows[0].ok;
      if (!locked) {
        client.release();
        return null;
      }
      // Đã giữ khóa nên mọi dòng RUNNING còn lại là của instance đã chết.
      await client.query(
        "UPDATE reconciliation_runs SET status='ABORTED',finished_at=now() WHERE status='RUNNING'",
      );
      const id = uuidv7();
      await client.query(
        "INSERT INTO reconciliation_runs(id,run_at,matched,mismatched,details,trigger,status,requested_by) VALUES($1::uuid,now(),0,0,'{}'::jsonb,$2,'RUNNING',$3)",
        [id, trigger, requestedBy],
      );
      const done = this.execute(client, id, trigger, trace);
      this.inflight.add(done);
      void done.finally(() => this.inflight.delete(done));
      return { id, done };
    } catch (error) {
      if (locked)
        await client
          .query("SELECT pg_advisory_unlock(hashtextextended($1,0))", [LOCK_KEY])
          .catch(() => undefined);
      client.release(true);
      throw error;
    }
  }

  /** Chạy đồng bộ (cron nội bộ, test): undefined nếu instance khác đang chạy. */
  async runOnce(trigger: RunTrigger, trace: string): Promise<RunSummary | undefined> {
    const handle = await this.start(trigger, null, trace);
    return handle?.done;
  }

  private async execute(
    client: PoolClient,
    runId: string,
    trigger: RunTrigger,
    trace: string,
  ): Promise<RunSummary | undefined> {
    const started = Date.now();
    const s: RunSummary = {
      id: runId,
      scanned: 0,
      matched: 0,
      mismatched: 0,
      applied: 0,
      errored: 0,
    };
    const kinds: Record<string, number> = {};
    const closed = { expired: 0 };
    const log = { request_id: runId, trace_id: trace, run_id: runId, trigger };
    let status: "COMPLETED" | "ABORTED" = "COMPLETED";
    try {
      const candidates = await this.claim(client);
      const gap = 1000 / this.env.PAYMENT_RECONCILIATION_RATE_PER_SEC;
      let nextCall = Date.now();
      for (const c of candidates) {
        s.scanned++;
        const wait = nextCall - Date.now();
        if (wait > 0) await sleep(wait);
        nextCall = Date.now() + gap;
        try {
          const kind = await this.reconcile(client, runId, c, s, closed, trace);
          if (kind) kinds[kind] = (kinds[kind] ?? 0) + 1;
        } catch (error) {
          s.errored++;
          this.logger.error(
            { ...log, payment_id: c.id, err: error instanceof Error ? error.message : "unknown" },
            "payment reconciliation: payment failed",
          );
        }
      }
    } catch (error) {
      status = "ABORTED";
      this.logger.error(
        { ...log, err: error instanceof Error ? error.message : "unknown" },
        "payment reconciliation: run aborted",
      );
    }
    try {
      await client.query(
        `UPDATE reconciliation_runs SET status=$2,scanned=$3,matched=$4,mismatched=$5,applied=$6,errored=$7,
         details=$8::jsonb,finished_at=now() WHERE id=$1::uuid`,
        [
          runId,
          status,
          s.scanned,
          s.matched,
          s.mismatched,
          s.applied,
          s.errored,
          JSON.stringify({ by_kind: kinds, ...closed }),
        ],
      );
    } catch {
      status = "ABORTED";
    }
    try {
      await client.query("SELECT pg_advisory_unlock(hashtextextended($1,0))", [LOCK_KEY]);
      client.release();
    } catch {
      client.release(true); // đóng connection: khóa session tự nhả
    }
    const seconds = (Date.now() - started) / 1000;
    this.metrics.reconRuns.inc({ trigger, result: status.toLowerCase() });
    this.metrics.reconLastRun.set({ trigger }, Date.now() / 1000);
    this.metrics.reconLastDuration.set({ trigger }, seconds);
    this.logger.info(
      { ...log, ...s, ...closed, status, duration_s: seconds },
      "payment reconciliation finished",
    );
    return status === "COMPLETED" ? s : undefined;
  }

  /** Chọn và đánh dấu lô trong một câu lệnh: instance khác (nếu có) không lấy trùng. */
  private claim(client: PoolClient): Promise<Candidate[]> {
    const e = this.env;
    return client
      .query<Candidate>(
        `WITH c AS (
           SELECT id FROM payments
           WHERE status='PENDING'
             AND created_at < now() - ($1::int * interval '1 second')
             AND created_at > now() - ($2::int * interval '1 hour')
             AND (last_reconciled_at IS NULL OR last_reconciled_at < now() - ($3::int * interval '1 second'))
             AND ((provider='MOCK' AND $5::boolean) OR (provider='VNPAY' AND $6::boolean))
           ORDER BY last_reconciled_at NULLS FIRST, created_at, id
           LIMIT $4::int FOR UPDATE SKIP LOCKED)
         UPDATE payments p SET last_reconciled_at=now() FROM c WHERE p.id=c.id
         RETURNING p.id,p.provider,p.amount_vnd::text,p.status,p.redirect_url,p.mock_data,
           p.expires_at <= now() - ($7::int * interval '1 second') AS past_grace`,
        [
          e.PAYMENT_RECONCILIATION_PENDING_AFTER_SEC,
          e.PAYMENT_RECONCILIATION_MAX_AGE_HOURS,
          e.PAYMENT_RECONCILIATION_RECHECK_SEC,
          e.PAYMENT_RECONCILIATION_BATCH_SIZE,
          e.MOCK_PAYMENT_ENABLED,
          e.VNPAY_ENABLED,
          e.PAYMENT_RECONCILIATION_EXPIRY_GRACE_SEC,
        ],
      )
      .then((r) => r.rows.sort((a, b) => a.id.localeCompare(b.id)));
  }

  private async query(c: Candidate): Promise<GatewayPaymentState> {
    const adapter = this.payments.adapterFor(c.provider);
    // vnp_CreateDate nằm trong URL đã lưu; cổng giả kiểu cũ (auto) không có.
    const date = new URL(c.redirect_url).searchParams.get("vnp_CreateDate") ?? "";
    try {
      return await adapter.queryPayment({
        paymentId: c.id,
        amountVnd: Number(c.amount_vnd),
        transactionDate: date,
        mockData: c.mock_data,
      });
    } catch {
      return { status: "UNKNOWN", code: "QUERY_THREW" };
    }
  }

  /**
   * Đóng payment quá hạn mà cổng xác nhận chưa thu tiền, và đóng chênh lệch NOT_FOUND tương ứng trong cùng
   * transaction. Không phát event: đơn đã tự hết hạn ở booking/resale. Trả false nếu không còn đủ điều kiện.
   */
  private expire(
    runId: string,
    c: Candidate,
    gateway: "NOT_FOUND" | "PENDING",
    trace: string,
  ): Promise<boolean> {
    return this.repo.db.transaction(async (exec) => {
      const tx = new PaymentTransaction(exec);
      if (!(await tx.expire(c.id, this.env.PAYMENT_RECONCILIATION_EXPIRY_GRACE_SEC))) return false;
      const detail = JSON.stringify({ applied_via: "expiry", gateway_answer: gateway });
      if (gateway === "NOT_FOUND")
        await exec.query(
          `${insertDiscrepancy},resolution='APPLIED',detail=EXCLUDED.detail RETURNING id`,
          [
            uuidv7(),
            runId,
            c.id,
            "NOT_FOUND_AT_GATEWAY",
            "APPLIED",
            c.status,
            gateway,
            Number(c.amount_vnd),
            null,
            detail,
          ],
        );
      else
        await exec.query(
          `UPDATE payment_reconciliation_discrepancies SET resolution='APPLIED',detail=$2::jsonb,last_seen_at=now()
           WHERE payment_id=$1::uuid AND kind='NOT_FOUND_AT_GATEWAY' AND resolution='OPEN' RETURNING id`,
          [c.id, detail],
        );
      this.logger.info(
        { request_id: runId, trace_id: trace, payment_id: c.id, gateway_answer: gateway },
        "payment expired: gateway has not collected money",
      );
      return true;
    });
  }

  /**
   * Trả loại chênh lệch đã ghi (nếu có). Trạng thái chỉ đổi qua PaymentService.receive (IPN) hoặc expire()
   * (quá hạn, chưa thu tiền).
   */
  private async reconcile(
    client: PoolClient,
    runId: string,
    c: Candidate,
    s: RunSummary,
    closed: { expired: number },
    trace: string,
  ): Promise<DiscrepancyKind | undefined> {
    const state = await this.query(c);
    const local = Number(c.amount_vnd);
    const outcome = (o: "matched" | "mismatched" | "error") =>
      this.metrics.reconPayments.inc({ outcome: o });
    const record = async (
      kind: DiscrepancyKind,
      resolution: "APPLIED" | "OPEN",
      gatewayStatus: string,
      gatewayAmount: number | null,
      detail: View = {},
    ) => {
      await client.query(insertDiscrepancy, [
        uuidv7(),
        runId,
        c.id,
        kind,
        resolution,
        c.status,
        gatewayStatus,
        local,
        gatewayAmount,
        JSON.stringify(detail),
      ]);
      s.mismatched++;
      outcome("mismatched");
      return kind;
    };
    switch (state.status) {
      case "PENDING":
      case "NOT_FOUND":
        // Cổng trả lời chắc chắn là chưa thu tiền. Còn trong hạn + ân hạn thì chờ (khách có thể đang thanh toán).
        if (c.past_grace && (await this.expire(runId, c, state.status, trace))) {
          closed.expired++;
          if (state.status === "NOT_FOUND") {
            s.mismatched++;
            s.applied++;
            outcome("mismatched");
            return "NOT_FOUND_AT_GATEWAY";
          }
        }
        s.matched++;
        outcome("matched");
        return undefined;
      case "ATTENTION":
        return record("GATEWAY_ATTENTION", "OPEN", state.code, null, { code: state.code });
      case "UNKNOWN":
        s.errored++;
        outcome("error");
        this.logger.warn(
          { request_id: runId, trace_id: trace, payment_id: c.id, code: state.code },
          "payment reconciliation: gateway answer unusable",
        );
        return undefined;
      case "PAID":
      case "FAILED": {
        const gatewayStatus = state.status === "PAID" ? "SUCCEEDED" : "FAILED";
        if (state.amountVnd !== local)
          return record("AMOUNT_MISMATCH", "OPEN", gatewayStatus, state.amountVnd);
        // Cùng đường xử lý với IPN: khóa dòng, cập nhật có điều kiện, Outbox cùng transaction.
        const code = await this.payments.receive(
          c.provider,
          {
            paymentId: c.id,
            amountVnd: state.amountVnd,
            providerTxnId: state.providerTxnId,
            succeeded: state.status === "PAID",
            paidAt: state.paidAt,
            reason: state.reason,
          },
          `recon-${runId}`,
        );
        if (code === "02") {
          // IPN tới giữa lúc quét và áp dụng: đã khớp.
          s.matched++;
          outcome("matched");
          return undefined;
        }
        if (code !== "00") {
          s.errored++;
          outcome("error");
          return undefined;
        }
        s.applied++;
        return record("STATUS_MISMATCH", "APPLIED", gatewayStatus, state.amountVnd, {
          applied_via: "ipn_path",
        });
      }
    }
  }

  // ---- Admin API ----
  private admin(user: AuthUser): void {
    // Đối soát là việc toàn nền tảng: ADMIN có organizer_id (giới hạn tenant) không được xem/kích hoạt.
    if (
      !user.roles.includes("ADMIN") ||
      !z.string().uuid().safeParse(user.userId).success ||
      user.organizerId !== undefined
    )
      throw new ProblemException("FORBIDDEN", 403, "Platform-wide ADMIN principal required");
  }
  async listRuns(user: AuthUser, limit: number, cursor: string | undefined): Promise<View> {
    this.admin(user);
    const { rows } = await this.repo.pool.query<View & { id: string }>(
      `SELECT ${runColumns} FROM reconciliation_runs WHERE ($1::uuid IS NULL OR id<$1::uuid) ORDER BY id DESC LIMIT $2::int`,
      [cursor ?? null, limit + 1],
    );
    const items = rows.slice(0, limit);
    return { items, next_cursor: rows.length > limit ? items[limit - 1].id : null };
  }
  async listDiscrepancies(
    user: AuthUser,
    runId: string,
    limit: number,
    cursor: string | undefined,
  ): Promise<View> {
    this.admin(user);
    const run = await this.repo.pool.query("SELECT 1 FROM reconciliation_runs WHERE id=$1::uuid", [
      runId,
    ]);
    if (run.rowCount !== 1)
      throw new ProblemException(
        "RECONCILIATION_RUN_NOT_FOUND",
        404,
        "Reconciliation run not found",
      );
    const { rows } = await this.repo.pool.query<View & { id: string }>(
      `SELECT d.id,d.run_id,d.payment_id,p.purpose,
              CASE WHEN p.purpose='ORDER' THEN p.ref_id END AS order_id,
              CASE WHEN p.purpose='RESALE' THEN p.ref_id END AS resale_order_id,
              p.provider,d.kind,d.resolution,d.local_status,d.gateway_status,
              d.local_amount_vnd::text,d.gateway_amount_vnd::text,d.seen_count,d.last_seen_at,d.created_at
       FROM payment_reconciliation_discrepancies d JOIN payments p ON p.id=d.payment_id
       WHERE d.run_id=$1::uuid AND ($2::uuid IS NULL OR d.id>$2::uuid) ORDER BY d.id LIMIT $3::int`,
      [runId, cursor ?? null, limit + 1],
    );
    const items = rows.slice(0, limit);
    return { items, next_cursor: rows.length > limit ? items[limit - 1].id : null };
  }
  async trigger(user: AuthUser, key: string, trace: string): Promise<View> {
    this.admin(user);
    if (!key || key.length > 200 || !/^[\x21-\x7e]+$/.test(key))
      throw new ProblemException(
        "INVALID_IDEMPOTENCY_KEY",
        400,
        "Idempotency-Key required, 1-200 visible ASCII characters",
      );
    const hash = createHash("sha256")
      .update(JSON.stringify({ user: user.userId, action: "payment.reconciliation.run" }))
      .digest("hex");
    return this.repo.db.transaction(async (exec) => {
      await exec.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
        `reconciliation-request:${key}`,
      ]);
      const [old] = await exec.query<{ request_hash: string; response: View }>(
        "SELECT request_hash,response FROM reconciliation_requests WHERE key=$1",
        [key],
      );
      if (old) {
        if (old.request_hash !== hash)
          throw new ProblemException(
            "IDEMPOTENCY_KEY_REUSED",
            422,
            "Key belongs to another request",
          );
        return old.response;
      }
      const [recent] = await exec.query<{ wait: number }>(
        `SELECT ceil(extract(epoch FROM (run_at + ($1::int * interval '1 second') - now())))::int AS wait
         FROM reconciliation_runs WHERE trigger='MANUAL' AND run_at > now() - ($1::int * interval '1 second')
         ORDER BY run_at DESC LIMIT 1`,
        [this.env.PAYMENT_RECONCILIATION_MANUAL_COOLDOWN_SEC],
      );
      if (recent)
        throw new ProblemException(
          "RECONCILIATION_RATE_LIMITED",
          429,
          "A manual reconciliation was triggered recently",
          { retry_after_seconds: recent.wait },
        );
      const handle = await this.start("MANUAL", user.userId, trace);
      if (!handle)
        throw new ProblemException(
          "RECONCILIATION_RUNNING",
          409,
          "A reconciliation run is already in progress",
        );
      const response = { id: handle.id, status: "RUNNING" };
      await exec.query(
        "INSERT INTO reconciliation_requests(id,key,request_hash,response) VALUES($1::uuid,$2,$3,$4::jsonb) RETURNING id",
        [uuidv7(), key, hash, JSON.stringify(response)],
      );
      await new OutboxService().add(
        exec,
        newMessage(
          "AuditRecorded",
          {
            actor_id: user.userId,
            action: "payment.reconciliation.run",
            resource_type: "payment_reconciliation",
            resource_id: handle.id,
          },
          { trace_id: trace },
        ),
        handle.id,
      );
      return response;
    });
  }
}
