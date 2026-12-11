import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { AuthUser } from "@ticketing/auth-guard";
import { ProblemException } from "@ticketing/common";
import { EventMessage, newMessage } from "@ticketing/event-contracts";
import { OutboxService, PermanentError, SqlExecutor } from "@ticketing/outbox-inbox";
import { ENV } from "../../app.tokens";
import { Env } from "../../config/env.schema";
import { BankAccountCrypto } from "../crypto/bank-account.crypto";
import { FinanceRepository } from "../finance.repository";
import { FinanceIdempotencyService } from "../idempotency/idempotency.service";
import { splitPlatformFee } from "../ledger/fee";
import {
  getLedgerBalances,
  postLedgerTransaction,
  providerOfPayment,
} from "../ledger/ledger.helper";
import {
  ForfeitResalePayoutDto,
  HoldResalePayoutDto,
  RejectResalePayoutDto,
  PayResalePayoutDto,
  ResalePayoutBankDetailsResponse,
  ResalePayoutPageResponse,
  ResalePayoutResponse,
  SellerAccountResponse,
  UpsertSellerAccountDto,
} from "./resale-payouts.dto";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

interface PayoutRow {
  id: string;
  escrow_id: string;
  resale_order_id: string;
  listing_id: string;
  payment_id: string;
  seller_id: string;
  organizer_id: string | null;
  reason: string;
  gross_amount_vnd: string;
  platform_fee_rate: string;
  platform_fee_vnd: string;
  payout_amount_vnd: string;
  status: "PENDING_APPROVAL" | "APPROVED" | "ON_HOLD" | "PAID" | "REJECTED";
  hold_reason: string | null;
  held_from: string | null;
  reject_reason: string | null;
  unclaimed_resolution: "RETURN_APPROVED" | "RETURNED" | "FORFEITED" | null;
  resolution_note: string | null;
  bank_code: string | null;
  bank_name: string | null;
  account_holder_name: string | null;
  account_number_enc: Buffer | null;
  account_number_last4: string | null;
  key_id: string | null;
  approved_at: Date | null;
  paid_at: Date | null;
  bank_reference: string | null;
  note: string | null;
  version: number;
  created_at: Date;
  event_id: string | null;
  event_title: string | null;
  seller_name: string | null;
}
const COLUMNS = `id,escrow_id,resale_order_id,listing_id,payment_id,seller_id,organizer_id,reason,gross_amount_vnd::text,
  platform_fee_rate::text,platform_fee_vnd::text,payout_amount_vnd::text,status,bank_code,bank_name,account_holder_name,
  account_number_enc,account_number_last4,key_id,approved_at,paid_at,bank_reference,note,hold_reason,held_from,reject_reason,unclaimed_resolution,resolution_note,version,created_at,
  (SELECT o.event_id FROM resale_order_events o WHERE o.resale_order_id=resale_payouts.resale_order_id) AS event_id,
  (SELECT e.title FROM resale_order_events o JOIN events_ref e ON e.event_id=o.event_id WHERE o.resale_order_id=resale_payouts.resale_order_id) AS event_title,
  (SELECT a.account_holder_name FROM seller_payout_accounts a WHERE a.user_id=resale_payouts.seller_id) AS seller_name`;

/** `internal=false` (người bán) ẩn lý do tạm giữ/từ chối: đó là ghi chú nội bộ của Admin. */
function view(row: PayoutRow, internal = true): ResalePayoutResponse {
  return {
    id: row.id,
    escrow_id: row.escrow_id,
    resale_order_id: row.resale_order_id,
    listing_id: row.listing_id,
    payment_id: row.payment_id,
    seller_id: row.seller_id,
    seller_name: row.seller_name,
    seller_email: null,
    event_id: row.event_id,
    event_title: row.event_title,
    reason: row.reason,
    gross_amount_vnd: row.gross_amount_vnd,
    platform_fee_rate: row.platform_fee_rate,
    platform_fee_vnd: row.platform_fee_vnd,
    payout_amount_vnd: row.payout_amount_vnd,
    status: row.status,
    hold_reason: internal ? row.hold_reason : null,
    held_from: internal ? row.held_from : null,
    reject_reason: internal ? row.reject_reason : null,
    unclaimed_resolution: row.unclaimed_resolution,
    resolution_note: internal ? row.resolution_note : null,
    bank: row.bank_code
      ? {
          bank_code: row.bank_code,
          bank_name: row.bank_name!,
          account_holder_name: row.account_holder_name!,
          account_number_last4: row.account_number_last4!,
        }
      : null,
    approved_at: row.approved_at?.toISOString() ?? null,
    paid_at: row.paid_at?.toISOString() ?? null,
    bank_reference: row.bank_reference,
    note: row.note,
    version: row.version,
    created_at: row.created_at.toISOString(),
  };
}

/** Chi trả cho người bán resale: ghi nhận khi escrow được giải ngân, Admin duyệt rồi chuyển khoản thủ công. */
@Injectable()
export class ResalePayoutsService {
  private readonly outbox = new OutboxService();
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly repo: FinanceRepository,
    private readonly crypto: BankAccountCrypto,
    private readonly idempotency: FinanceIdempotencyService,
  ) {}

  private async audit(
    exec: SqlExecutor,
    actor: string | null,
    action: string,
    resourceId: string,
    resourceType: string,
    state: Record<string, unknown>,
    traceId?: string,
    tenant?: string | null,
  ): Promise<void> {
    await this.outbox.add(
      exec,
      newMessage(
        "AuditRecorded",
        {
          actor_id: actor,
          action,
          resource_type: resourceType,
          resource_id: resourceId,
          after_state: state,
        },
        { trace_id: traceId, tenant_id: tenant ?? undefined },
      ),
      resourceId,
    );
  }

  private assertPlatformAdmin(user: AuthUser): void {
    // Tiền người bán thuộc sàn: Admin của một organizer không được xem/duyệt.
    if (user.organizerId)
      throw new ProblemException("FORBIDDEN", 403, "Chỉ Admin toàn sàn được quản lý payout resale");
  }

  /**
   * ResaleEscrowReleased → payout PENDING_APPROVAL và bút toán ghi nhận công nợ với người bán:
   * Nợ PROVIDER_RECEIVABLE gross / Có SELLER_PAYABLE net / Có PLATFORM_FEE_REVENUE fee.
   * Khóa nghiệp vụ escrow_id: message trùng không ghi hai lần.
   */
  async accrue(exec: SqlExecutor, message: EventMessage<"ResaleEscrowReleased">): Promise<void> {
    const d = message.data;
    const gross = BigInt(d.amount_vnd);
    if (gross <= 0n) throw new PermanentError("RESALE_PAYOUT_AMOUNT_INVALID");
    // Tuần tự hóa các lần giao song song của cùng một đơn để lần sau thấy payout đã có thay vì đụng unique index.
    await exec.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 501))", [
      `resale-accrue:${d.resale_order_id}`,
    ]);
    const [byOrder] = await exec.query<{ escrow_id: string; gross_amount_vnd: string }>(
      "SELECT escrow_id,gross_amount_vnd::text FROM resale_payouts WHERE resale_order_id=$1::uuid",
      [d.resale_order_id],
    );
    if (byOrder) {
      if (byOrder.escrow_id === d.escrow_id && BigInt(byOrder.gross_amount_vnd) === gross) return;
      throw new PermanentError("RESALE_PAYOUT_CONFLICT");
    }
    const { platformFee, organizerShare: net } = splitPlatformFee(
      gross,
      this.env.RESALE_PLATFORM_FEE_RATE,
    );
    const provider = await providerOfPayment(exec, d.payment_id);
    const id = randomUUID();
    await exec.query(
      `INSERT INTO resale_payouts (id,escrow_id,resale_order_id,listing_id,payment_id,seller_id,organizer_id,reason,
         gross_amount_vnd,platform_fee_rate,platform_fee_vnd,payout_amount_vnd,status)
       VALUES ($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,$8,$9::bigint,$10::numeric,$11::bigint,$12::bigint,'PENDING_APPROVAL')
       RETURNING id`,
      [
        id,
        d.escrow_id,
        d.resale_order_id,
        d.listing_id,
        d.payment_id,
        d.seller_id,
        message.tenant_id ?? null,
        d.reason,
        gross.toString(),
        this.env.RESALE_PLATFORM_FEE_RATE.toFixed(4),
        platformFee.toString(),
        net.toString(),
      ],
    );
    await postLedgerTransaction(exec, {
      referenceId: id,
      kind: "RESALE_ACCRUAL",
      refType: "RESALE_PAYOUT",
      entries: [
        // Phải thu thuộc đúng cổng đã thu tiền của đơn resale; thiếu bản ghi thì ở phần chưa phân bổ (ADR-0030).
        { account: "PROVIDER_RECEIVABLE", debitVnd: gross, provider },
        { account: "SELLER_PAYABLE", creditVnd: net },
        { account: "PLATFORM_FEE_REVENUE", creditVnd: platformFee },
      ],
    });
    await this.audit(
      exec,
      null,
      "RESALE_PAYOUT_ACCRUED",
      id,
      "resale_payout",
      {
        escrow_id: d.escrow_id,
        gross_amount_vnd: gross.toString(),
        platform_fee_vnd: platformFee.toString(),
        payout_amount_vnd: net.toString(),
      },
      message.trace_id,
      message.tenant_id,
    );
    // Người bán chưa có tài khoản nhận tiền thì Admin chưa duyệt được: nhắc họ đăng ký (ADR-0030).
    const [account] = await exec.query<{ user_id: string }>(
      "SELECT user_id FROM seller_payout_accounts WHERE user_id=$1::uuid",
      [d.seller_id],
    );
    if (!account) {
      await this.outbox.add(
        exec,
        newMessage(
          "ResalePayoutAccountRequired",
          {
            payout_id: id,
            resale_order_id: d.resale_order_id,
            listing_id: d.listing_id,
            seller_id: d.seller_id,
            amount_vnd: Number(net),
          },
          { trace_id: message.trace_id },
        ),
        d.listing_id,
      );
    }
  }

  // ---------------------------------------------------------------- tài khoản nhận tiền của người bán

  async upsertAccount(
    user: AuthUser,
    input: UpsertSellerAccountDto,
    traceId?: string,
  ): Promise<SellerAccountResponse> {
    const bankCode = input.bank_code.trim().toUpperCase();
    const normalized = this.crypto.normalizeAccountNumber(input.account_number);
    const { last4, masked } = this.crypto.maskAccountNumber(normalized);
    const encrypted = this.crypto.encrypt(["seller-account", user.userId], normalized);
    return this.repo.db.transaction(async (exec) => {
      const [row] = await exec.query<{ version: number }>(
        `INSERT INTO seller_payout_accounts (id,user_id,bank_code,bank_name,account_holder_name,account_number_enc,account_number_last4,account_number_masked,key_id)
         VALUES ($1::uuid,$2::uuid,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (user_id) DO UPDATE SET bank_code=EXCLUDED.bank_code,bank_name=EXCLUDED.bank_name,
           account_holder_name=EXCLUDED.account_holder_name,account_number_enc=EXCLUDED.account_number_enc,
           account_number_last4=EXCLUDED.account_number_last4,account_number_masked=EXCLUDED.account_number_masked,
           key_id=EXCLUDED.key_id,version=seller_payout_accounts.version+1,updated_at=now()
         RETURNING version`,
        [
          randomUUID(),
          user.userId,
          bankCode,
          input.bank_name.trim(),
          input.account_holder_name.trim(),
          encrypted.ciphertext,
          last4,
          masked,
          encrypted.keyId,
        ],
      );
      // Audit không chứa số tài khoản (kể cả đã che) ngoài 4 số cuối.
      await this.audit(
        exec,
        user.userId,
        "SELLER_PAYOUT_ACCOUNT_UPSERTED",
        user.userId,
        "seller_payout_account",
        {
          bank_code: bankCode,
          account_number_last4: last4,
          version: row.version,
        },
        traceId,
      );
      return {
        user_id: user.userId,
        bank_code: bankCode,
        bank_name: input.bank_name.trim(),
        account_holder_name: input.account_holder_name.trim(),
        account_number_masked: masked,
        version: row.version,
      };
    });
  }

  async getAccount(user: AuthUser): Promise<SellerAccountResponse> {
    const [row] = await this.repo.db.transaction((exec) =>
      exec.query<SellerAccountResponse & { user_id: string }>(
        "SELECT user_id,bank_code,bank_name,account_holder_name,account_number_masked,version FROM seller_payout_accounts WHERE user_id=$1::uuid",
        [user.userId],
      ),
    );
    if (!row)
      throw new ProblemException(
        "SELLER_ACCOUNT_NOT_FOUND",
        404,
        "Chưa đăng ký tài khoản nhận tiền",
      );
    return row;
  }

  // ---------------------------------------------------------------- đọc

  async listMine(
    user: AuthUser,
    cursor: string | undefined,
    limit: number,
  ): Promise<ResalePayoutPageResponse> {
    return this.page({ sellerId: user.userId, cursor, limit }, false);
  }

  async list(
    user: AuthUser,
    query: { status?: string; resolution?: string; cursor?: string; limit: number },
  ): Promise<ResalePayoutPageResponse> {
    this.assertPlatformAdmin(user);
    return this.page(query);
  }

  private async page(
    query: {
      status?: string;
      resolution?: string;
      sellerId?: string;
      cursor?: string;
      limit: number;
    },
    internal = true,
  ): Promise<ResalePayoutPageResponse> {
    if (query.cursor !== undefined && !UUID_RE.test(query.cursor)) {
      throw new ProblemException("INVALID_CURSOR", 400, "Cursor phải là UUID hợp lệ");
    }
    const rows = await this.repo.db.transaction((exec) =>
      exec.query<PayoutRow>(
        `SELECT ${COLUMNS} FROM resale_payouts WHERE ($1::text IS NULL OR status=$1) AND ($2::uuid IS NULL OR seller_id=$2::uuid)
         AND ($3::uuid IS NULL OR (created_at, id) < (SELECT created_at, id FROM resale_payouts WHERE id=$3::uuid))
         AND ($5::text IS NULL OR ($5='UNRESOLVED' AND status='REJECTED' AND unclaimed_resolution IS NULL) OR unclaimed_resolution=$5)
         ORDER BY created_at DESC, id DESC LIMIT $4`,
        [
          query.status ?? null,
          query.sellerId ?? null,
          query.cursor ?? null,
          query.limit + 1,
          query.resolution ?? null,
        ],
      ),
    );
    const items = rows.slice(0, query.limit).map((row) => view(row, internal));
    return { items, next_cursor: rows.length > query.limit ? items[items.length - 1].id : null };
  }

  async get(user: AuthUser, id: string): Promise<ResalePayoutResponse> {
    this.assertPlatformAdmin(user);
    const [row] = await this.repo.db.transaction((exec) =>
      exec.query<PayoutRow>(`SELECT ${COLUMNS} FROM resale_payouts WHERE id=$1::uuid`, [id]),
    );
    if (!row) throw new ProblemException("PAYOUT_NOT_FOUND", 404, "Không tìm thấy payout");
    return view(row);
  }

  private async lockPayout(exec: SqlExecutor, id: string): Promise<PayoutRow> {
    const [row] = await exec.query<PayoutRow>(
      `SELECT ${COLUMNS} FROM resale_payouts WHERE id=$1::uuid FOR UPDATE`,
      [id],
    );
    if (!row) throw new ProblemException("PAYOUT_NOT_FOUND", 404, "Không tìm thấy payout");
    return row;
  }

  // ---------------------------------------------------------------- duyệt, chuyển khoản

  /** PENDING_APPROVAL → APPROVED: chụp tài khoản nhận tiền của người bán (mã hóa lại theo payout) tại thời điểm duyệt. */
  async approve(
    id: string,
    user: AuthUser,
    key: string | undefined,
    traceId?: string,
  ): Promise<ResalePayoutResponse> {
    this.assertPlatformAdmin(user);
    return this.idempotency.execute(
      `resale-payout:approve:${id}`,
      key,
      user,
      { id },
      async (exec) => {
        const payout = await this.lockPayout(exec, id);
        if (payout.status !== "PENDING_APPROVAL")
          throw new ProblemException(
            "INVALID_PAYOUT_STATE",
            409,
            `Payout đang ở trạng thái ${payout.status}`,
          );
        const [account] = await exec.query<{
          bank_code: string;
          bank_name: string;
          account_holder_name: string;
          account_number_enc: Buffer;
          account_number_last4: string;
          key_id: string;
        }>(
          "SELECT bank_code,bank_name,account_holder_name,account_number_enc,account_number_last4,key_id FROM seller_payout_accounts WHERE user_id=$1::uuid FOR SHARE",
          [payout.seller_id],
        );
        if (!account)
          throw new ProblemException(
            "SELLER_ACCOUNT_REQUIRED",
            409,
            "Người bán chưa đăng ký tài khoản nhận tiền",
          );
        const plain = this.crypto.decrypt(
          ["seller-account", payout.seller_id],
          account.key_id,
          account.account_number_enc,
        );
        const snapshot = this.crypto.encrypt(["resale-payout", payout.id], plain);
        const [updated] = await exec.query<PayoutRow>(
          `UPDATE resale_payouts SET status='APPROVED',bank_code=$2,bank_name=$3,account_holder_name=$4,account_number_enc=$5,
           account_number_last4=$6,key_id=$7,approved_by=$8::uuid,approved_at=now(),version=version+1,updated_at=now()
         WHERE id=$1::uuid AND status='PENDING_APPROVAL' AND version=$9 RETURNING ${COLUMNS}`,
          [
            payout.id,
            account.bank_code,
            account.bank_name,
            account.account_holder_name,
            snapshot.ciphertext,
            account.account_number_last4,
            snapshot.keyId,
            user.userId,
            payout.version,
          ],
        );
        if (!updated)
          throw new ProblemException("PAYOUT_CONFLICT", 409, "Payout vừa thay đổi đồng thời");
        await this.audit(
          exec,
          user.userId,
          "RESALE_PAYOUT_APPROVED",
          payout.id,
          "resale_payout",
          {
            status: "APPROVED",
            payout_amount_vnd: payout.payout_amount_vnd,
            account_number_last4: account.account_number_last4,
          },
          traceId,
          payout.organizer_id,
        );
        return view(updated);
      },
    );
  }

  /**
   * Từ chối vĩnh viễn (PENDING_APPROVAL/APPROVED/ON_HOLD → REJECTED). Tiền người bán chuyển từ SELLER_PAYABLE sang
   * UNCLAIMED_SELLER_FUNDS (quỹ chờ xử lý ngoài hệ thống, ADR-0025); phí nền tảng, người mua và vé không đổi.
   * Snapshot tài khoản ngân hàng bị xóa. PAID thì không từ chối được.
   */
  async reject(
    id: string,
    user: AuthUser,
    key: string | undefined,
    input: RejectResalePayoutDto,
    traceId?: string,
  ): Promise<ResalePayoutResponse> {
    this.assertPlatformAdmin(user);
    return this.idempotency.execute(
      `resale-payout:reject:${id}`,
      key,
      user,
      { id, ...input },
      async (exec) => {
        const payout = await this.lockPayout(exec, id);
        if (payout.status === "PAID" || payout.status === "REJECTED")
          throw new ProblemException(
            "INVALID_PAYOUT_STATE",
            409,
            `Payout đang ở trạng thái ${payout.status}`,
          );
        const reason = input.reason.trim();
        const [updated] = await exec.query<PayoutRow>(
          `UPDATE resale_payouts SET status='REJECTED',reject_reason=$3,rejected_by=$4::uuid,rejected_at=now(),
           held_from=NULL,hold_reason=NULL,held_by=NULL,held_at=NULL,
           bank_code=NULL,bank_name=NULL,account_holder_name=NULL,account_number_enc=NULL,account_number_last4=NULL,key_id=NULL,
           version=version+1,updated_at=now()
         WHERE id=$1::uuid AND status=$2 AND version=$5 RETURNING ${COLUMNS}`,
          [payout.id, payout.status, reason, user.userId, payout.version],
        );
        if (!updated)
          throw new ProblemException("PAYOUT_CONFLICT", 409, "Payout vừa thay đổi đồng thời");
        await postLedgerTransaction(exec, {
          referenceId: payout.id,
          kind: "RESALE_PAYOUT_REJECTED",
          refType: "RESALE_PAYOUT",
          entries: [
            { account: "SELLER_PAYABLE", debitVnd: BigInt(payout.payout_amount_vnd) },
            { account: "UNCLAIMED_SELLER_FUNDS", creditVnd: BigInt(payout.payout_amount_vnd) },
          ],
        });
        await this.audit(
          exec,
          user.userId,
          "RESALE_PAYOUT_REJECTED",
          payout.id,
          "resale_payout",
          { from: payout.status, reason, amount_vnd: payout.payout_amount_vnd },
          traceId,
          payout.organizer_id,
        );
        await this.outbox.add(
          exec,
          newMessage(
            "ResalePayoutRejected",
            {
              payout_id: payout.id,
              resale_order_id: payout.resale_order_id,
              listing_id: payout.listing_id,
              seller_id: payout.seller_id,
              amount_vnd: Number(payout.payout_amount_vnd),
            },
            { trace_id: traceId, tenant_id: payout.organizer_id ?? undefined },
          ),
          payout.listing_id,
        );
        return view(updated);
      },
    );
  }

  // ------------------------------------------- xử lý quỹ chờ xử lý (payout REJECTED, ADR-0025)

  /** Khóa payout REJECTED chưa xử lý quỹ (hoặc đúng trạng thái xử lý yêu cầu). */
  private assertUnclaimed(payout: PayoutRow, expected: PayoutRow["unclaimed_resolution"]): void {
    if (payout.status !== "REJECTED" || payout.unclaimed_resolution !== expected)
      throw new ProblemException(
        "INVALID_PAYOUT_STATE",
        409,
        payout.status !== "REJECTED"
          ? `Payout đang ở trạng thái ${payout.status}`
          : `Quỹ chờ xử lý của payout đang ở bước ${payout.unclaimed_resolution ?? "CHƯA XỬ LÝ"}`,
      );
  }

  /** REJECTED chưa xử lý → FORFEITED: sung công vào PLATFORM_OTHER_INCOME (bắt buộc lý do, audit). Trạng thái cuối. */
  async forfeit(
    id: string,
    user: AuthUser,
    key: string | undefined,
    input: ForfeitResalePayoutDto,
    traceId?: string,
  ): Promise<ResalePayoutResponse> {
    this.assertPlatformAdmin(user);
    return this.idempotency.execute(
      `resale-payout:forfeit:${id}`,
      key,
      user,
      { id, ...input },
      async (exec) => {
        const payout = await this.lockPayout(exec, id);
        this.assertUnclaimed(payout, null);
        const reason = input.reason.trim();
        const [updated] = await exec.query<PayoutRow>(
          `UPDATE resale_payouts SET unclaimed_resolution='FORFEITED',resolution_note=$2,resolved_by=$3::uuid,resolved_at=now(),
           version=version+1,updated_at=now()
         WHERE id=$1::uuid AND status='REJECTED' AND unclaimed_resolution IS NULL AND version=$4 RETURNING ${COLUMNS}`,
          [payout.id, reason, user.userId, payout.version],
        );
        if (!updated)
          throw new ProblemException("PAYOUT_CONFLICT", 409, "Payout vừa thay đổi đồng thời");
        const amount = BigInt(payout.payout_amount_vnd);
        await postLedgerTransaction(exec, {
          referenceId: payout.id,
          kind: "RESALE_UNCLAIMED_FORFEITED",
          refType: "RESALE_PAYOUT",
          entries: [
            { account: "UNCLAIMED_SELLER_FUNDS", debitVnd: amount },
            { account: "PLATFORM_OTHER_INCOME", creditVnd: amount },
          ],
        });
        await this.audit(
          exec,
          user.userId,
          "RESALE_UNCLAIMED_FORFEITED",
          payout.id,
          "resale_payout",
          { reason, amount_vnd: payout.payout_amount_vnd },
          traceId,
          payout.organizer_id,
        );
        return view(updated);
      },
    );
  }

  /**
   * REJECTED chưa xử lý → RETURN_APPROVED: chụp tài khoản HIỆN TẠI của người bán (mã hóa lại theo payout) để Admin
   * chuyển khoản trả lại. Chưa ghi sổ cái; tiền vẫn nằm ở UNCLAIMED_SELLER_FUNDS cho tới khi ghi nhận đã chuyển.
   */
  async approveReturn(
    id: string,
    user: AuthUser,
    key: string | undefined,
    traceId?: string,
  ): Promise<ResalePayoutResponse> {
    this.assertPlatformAdmin(user);
    return this.idempotency.execute(
      `resale-payout:return-approve:${id}`,
      key,
      user,
      { id },
      async (exec) => {
        const payout = await this.lockPayout(exec, id);
        this.assertUnclaimed(payout, null);
        const [account] = await exec.query<{
          bank_code: string;
          bank_name: string;
          account_holder_name: string;
          account_number_enc: Buffer;
          account_number_last4: string;
          key_id: string;
        }>(
          "SELECT bank_code,bank_name,account_holder_name,account_number_enc,account_number_last4,key_id FROM seller_payout_accounts WHERE user_id=$1::uuid FOR SHARE",
          [payout.seller_id],
        );
        if (!account)
          throw new ProblemException(
            "SELLER_ACCOUNT_REQUIRED",
            409,
            "Người bán chưa đăng ký tài khoản nhận tiền",
          );
        const plain = this.crypto.decrypt(
          ["seller-account", payout.seller_id],
          account.key_id,
          account.account_number_enc,
        );
        const snapshot = this.crypto.encrypt(["resale-payout", payout.id], plain);
        const [updated] = await exec.query<PayoutRow>(
          `UPDATE resale_payouts SET unclaimed_resolution='RETURN_APPROVED',bank_code=$2,bank_name=$3,account_holder_name=$4,
           account_number_enc=$5,account_number_last4=$6,key_id=$7,approved_by=$8::uuid,approved_at=now(),
           version=version+1,updated_at=now()
         WHERE id=$1::uuid AND status='REJECTED' AND unclaimed_resolution IS NULL AND version=$9 RETURNING ${COLUMNS}`,
          [
            payout.id,
            account.bank_code,
            account.bank_name,
            account.account_holder_name,
            snapshot.ciphertext,
            account.account_number_last4,
            snapshot.keyId,
            user.userId,
            payout.version,
          ],
        );
        if (!updated)
          throw new ProblemException("PAYOUT_CONFLICT", 409, "Payout vừa thay đổi đồng thời");
        await this.audit(
          exec,
          user.userId,
          "RESALE_UNCLAIMED_RETURN_APPROVED",
          payout.id,
          "resale_payout",
          {
            amount_vnd: payout.payout_amount_vnd,
            account_number_last4: account.account_number_last4,
          },
          traceId,
          payout.organizer_id,
        );
        return view(updated);
      },
    );
  }

  /**
   * RETURN_APPROVED → RETURNED: ghi nhận đã chuyển khoản trả lại người bán. Nợ UNCLAIMED_SELLER_FUNDS / Có PLATFORM_CASH
   * (kiểm tra đủ quỹ, mã giao dịch duy nhất toàn bảng) và phát `ResalePayoutPaid` để báo người bán.
   */
  async payReturn(
    id: string,
    user: AuthUser,
    key: string | undefined,
    input: PayResalePayoutDto,
    traceId?: string,
  ): Promise<ResalePayoutResponse> {
    this.assertPlatformAdmin(user);
    return this.idempotency.execute(
      `resale-payout:return-pay:${id}`,
      key,
      user,
      { id, ...input },
      async (exec) => {
        await exec.query("SELECT pg_advisory_xact_lock(406, 1)");
        const payout = await this.lockPayout(exec, id);
        this.assertUnclaimed(payout, "RETURN_APPROVED");
        const [duplicate] = await exec.query(
          "SELECT id FROM resale_payouts WHERE bank_reference=$1",
          [input.bank_reference],
        );
        if (duplicate)
          throw new ProblemException(
            "DUPLICATE_BANK_REFERENCE",
            409,
            "Mã giao dịch chuyển khoản đã được dùng cho payout khác",
          );
        const amount = BigInt(payout.payout_amount_vnd);
        const balances = await getLedgerBalances(exec);
        if (balances.platformCash < amount)
          throw new ProblemException(
            "INSUFFICIENT_PLATFORM_CASH",
            409,
            `Số dư quỹ sàn PLATFORM_CASH (${balances.platformCash.toString()} VND) không đủ để trả lại (${amount.toString()} VND). Hãy ghi nhận đối soát tiền về từ cổng thanh toán trước.`,
          );
        const [updated] = await exec.query<PayoutRow>(
          `UPDATE resale_payouts SET unclaimed_resolution='RETURNED',paid_by=$2::uuid,paid_at=now(),bank_reference=$3,
           note=COALESCE($4,note),resolved_by=$2::uuid,resolved_at=now(),version=version+1,updated_at=now()
         WHERE id=$1::uuid AND status='REJECTED' AND unclaimed_resolution='RETURN_APPROVED' AND version=$5 RETURNING ${COLUMNS}`,
          [
            payout.id,
            user.userId,
            input.bank_reference,
            input.note?.trim() || null,
            payout.version,
          ],
        );
        if (!updated)
          throw new ProblemException("PAYOUT_CONFLICT", 409, "Payout vừa thay đổi đồng thời");
        await postLedgerTransaction(exec, {
          referenceId: payout.id,
          kind: "RESALE_UNCLAIMED_RETURNED",
          refType: "RESALE_PAYOUT",
          entries: [
            { account: "UNCLAIMED_SELLER_FUNDS", debitVnd: amount },
            { account: "PLATFORM_CASH", creditVnd: amount },
          ],
        });
        await this.audit(
          exec,
          user.userId,
          "RESALE_UNCLAIMED_RETURNED",
          payout.id,
          "resale_payout",
          { bank_reference: input.bank_reference, amount_vnd: payout.payout_amount_vnd },
          traceId,
          payout.organizer_id,
        );
        await this.outbox.add(
          exec,
          newMessage(
            "ResalePayoutPaid",
            {
              payout_id: payout.id,
              resale_order_id: payout.resale_order_id,
              listing_id: payout.listing_id,
              seller_id: payout.seller_id,
              amount_vnd: Number(payout.payout_amount_vnd),
            },
            { trace_id: traceId, tenant_id: payout.organizer_id ?? undefined },
          ),
          payout.listing_id,
        );
        return view(updated);
      },
    );
  }

  /** Giải mã số tài khoản để Admin chuyển khoản; luôn ghi audit. */
  async bankDetails(
    id: string,
    user: AuthUser,
    traceId?: string,
  ): Promise<ResalePayoutBankDetailsResponse> {
    this.assertPlatformAdmin(user);
    return this.repo.db.transaction(async (exec) => {
      const [payout] = await exec.query<PayoutRow>(
        `SELECT ${COLUMNS} FROM resale_payouts WHERE id=$1::uuid`,
        [id],
      );
      if (!payout) throw new ProblemException("PAYOUT_NOT_FOUND", 404, "Không tìm thấy payout");
      if (payout.status === "PENDING_APPROVAL" || !payout.account_number_enc || !payout.key_id)
        throw new ProblemException("INVALID_PAYOUT_STATE", 409, "Payout chưa được duyệt");
      const accountNumber = this.crypto.decrypt(
        ["resale-payout", payout.id],
        payout.key_id,
        payout.account_number_enc,
      );
      await this.audit(
        exec,
        user.userId,
        "RESALE_PAYOUT_BANK_DETAILS_VIEWED",
        payout.id,
        "resale_payout",
        {
          account_number_last4: payout.account_number_last4,
        },
        traceId,
        payout.organizer_id,
      );
      return {
        payout_id: payout.id,
        bank_code: payout.bank_code!,
        bank_name: payout.bank_name!,
        account_holder_name: payout.account_holder_name!,
        account_number: accountNumber,
        payout_amount_vnd: payout.payout_amount_vnd,
        transfer_note: `VENTIX-RESALE-${payout.id.replace(/-/g, "").slice(0, 8).toUpperCase()}`,
      };
    });
  }

  /** PENDING_APPROVAL/APPROVED → ON_HOLD: dừng duyệt/chi trả, nhớ trạng thái cũ để tiếp tục. */
  async hold(
    id: string,
    user: AuthUser,
    key: string | undefined,
    input: HoldResalePayoutDto,
    traceId?: string,
  ): Promise<ResalePayoutResponse> {
    this.assertPlatformAdmin(user);
    return this.idempotency.execute(
      `resale-payout:hold:${id}`,
      key,
      user,
      { id, ...input },
      async (exec) => {
        const payout = await this.lockPayout(exec, id);
        if (payout.status !== "PENDING_APPROVAL" && payout.status !== "APPROVED")
          throw new ProblemException(
            "INVALID_PAYOUT_STATE",
            409,
            `Payout đang ở trạng thái ${payout.status}`,
          );
        const [updated] = await exec.query<PayoutRow>(
          `UPDATE resale_payouts SET status='ON_HOLD',held_from=$2,hold_reason=$3,held_by=$4::uuid,held_at=now(),
           version=version+1,updated_at=now()
         WHERE id=$1::uuid AND status=$2 AND version=$5 RETURNING ${COLUMNS}`,
          [payout.id, payout.status, input.reason.trim(), user.userId, payout.version],
        );
        if (!updated)
          throw new ProblemException("PAYOUT_CONFLICT", 409, "Payout vừa thay đổi đồng thời");
        await this.audit(
          exec,
          user.userId,
          "RESALE_PAYOUT_HELD",
          payout.id,
          "resale_payout",
          {
            from: payout.status,
            reason: input.reason.trim(),
          },
          traceId,
          payout.organizer_id,
        );
        await this.outbox.add(
          exec,
          newMessage(
            "ResalePayoutHeld",
            {
              hold_id: randomUUID(),
              payout_id: payout.id,
              resale_order_id: payout.resale_order_id,
              listing_id: payout.listing_id,
              seller_id: payout.seller_id,
              amount_vnd: Number(payout.payout_amount_vnd),
            },
            { trace_id: traceId, tenant_id: payout.organizer_id ?? undefined },
          ),
          payout.listing_id,
        );
        return view(updated);
      },
    );
  }

  /** ON_HOLD → trạng thái trước khi tạm giữ. */
  async resume(
    id: string,
    user: AuthUser,
    key: string | undefined,
    traceId?: string,
  ): Promise<ResalePayoutResponse> {
    this.assertPlatformAdmin(user);
    return this.idempotency.execute(
      `resale-payout:resume:${id}`,
      key,
      user,
      { id },
      async (exec) => {
        const payout = await this.lockPayout(exec, id);
        if (payout.status !== "ON_HOLD" || !payout.held_from)
          throw new ProblemException(
            "INVALID_PAYOUT_STATE",
            409,
            `Payout đang ở trạng thái ${payout.status}`,
          );
        const [updated] = await exec.query<PayoutRow>(
          `UPDATE resale_payouts SET status=held_from,held_from=NULL,hold_reason=NULL,held_by=NULL,held_at=NULL,
           version=version+1,updated_at=now()
         WHERE id=$1::uuid AND status='ON_HOLD' AND version=$2 RETURNING ${COLUMNS}`,
          [payout.id, payout.version],
        );
        if (!updated)
          throw new ProblemException("PAYOUT_CONFLICT", 409, "Payout vừa thay đổi đồng thời");
        await this.audit(
          exec,
          user.userId,
          "RESALE_PAYOUT_RESUMED",
          payout.id,
          "resale_payout",
          {
            to: updated.status,
          },
          traceId,
          payout.organizer_id,
        );
        await this.outbox.add(
          exec,
          newMessage(
            "ResalePayoutResumed",
            {
              resume_id: randomUUID(),
              payout_id: payout.id,
              resale_order_id: payout.resale_order_id,
              listing_id: payout.listing_id,
              seller_id: payout.seller_id,
              amount_vnd: Number(payout.payout_amount_vnd),
            },
            { trace_id: traceId, tenant_id: payout.organizer_id ?? undefined },
          ),
          payout.listing_id,
        );
        return view(updated);
      },
    );
  }

  /** APPROVED → PAID sau khi Admin đã chuyển khoản thủ công: ghi mã giao dịch và bút toán chi tiền. */
  async pay(
    id: string,
    user: AuthUser,
    key: string | undefined,
    input: PayResalePayoutDto,
    traceId?: string,
  ): Promise<ResalePayoutResponse> {
    this.assertPlatformAdmin(user);
    return this.idempotency.execute(
      `resale-payout:pay:${id}`,
      key,
      user,
      { id, ...input },
      async (exec) => {
        // Cùng khóa quỹ sàn với payout organizer để kiểm tra PLATFORM_CASH không bị chi trùng.
        await exec.query("SELECT pg_advisory_xact_lock(406, 1)");
        const payout = await this.lockPayout(exec, id);
        if (payout.status !== "APPROVED")
          throw new ProblemException(
            "INVALID_PAYOUT_STATE",
            409,
            `Payout đang ở trạng thái ${payout.status}`,
          );
        const [duplicate] = await exec.query(
          "SELECT id FROM resale_payouts WHERE bank_reference=$1",
          [input.bank_reference],
        );
        if (duplicate)
          throw new ProblemException(
            "DUPLICATE_BANK_REFERENCE",
            409,
            "Mã giao dịch chuyển khoản đã được dùng cho payout khác",
          );
        const amount = BigInt(payout.payout_amount_vnd);
        const balances = await getLedgerBalances(exec);
        if (balances.platformCash < amount)
          throw new ProblemException(
            "INSUFFICIENT_PLATFORM_CASH",
            409,
            `Số dư quỹ sàn PLATFORM_CASH (${balances.platformCash.toString()} VND) không đủ để chi trả (${amount.toString()} VND). Hãy ghi nhận đối soát tiền về từ cổng thanh toán trước.`,
          );
        const [updated] = await exec.query<PayoutRow>(
          `UPDATE resale_payouts SET status='PAID',paid_by=$2::uuid,paid_at=now(),bank_reference=$3,note=COALESCE($4,note),
           version=version+1,updated_at=now()
         WHERE id=$1::uuid AND status='APPROVED' AND version=$5 RETURNING ${COLUMNS}`,
          [
            payout.id,
            user.userId,
            input.bank_reference,
            input.note?.trim() || null,
            payout.version,
          ],
        );
        if (!updated)
          throw new ProblemException("PAYOUT_CONFLICT", 409, "Payout vừa thay đổi đồng thời");
        await postLedgerTransaction(exec, {
          referenceId: payout.id,
          kind: "RESALE_PAYOUT_DISBURSED",
          refType: "RESALE_PAYOUT",
          entries: [
            { account: "SELLER_PAYABLE", debitVnd: amount },
            { account: "PLATFORM_CASH", creditVnd: amount },
          ],
        });
        await this.audit(
          exec,
          user.userId,
          "RESALE_PAYOUT_PAID",
          payout.id,
          "resale_payout",
          {
            status: "PAID",
            bank_reference: input.bank_reference,
            payout_amount_vnd: payout.payout_amount_vnd,
          },
          traceId,
          payout.organizer_id,
        );
        // Notification báo cho người bán; cùng transaction với PAID, key listing_id như các sự kiện resale khác.
        await this.outbox.add(
          exec,
          newMessage(
            "ResalePayoutPaid",
            {
              payout_id: payout.id,
              resale_order_id: payout.resale_order_id,
              listing_id: payout.listing_id,
              seller_id: payout.seller_id,
              amount_vnd: Number(payout.payout_amount_vnd),
            },
            { trace_id: traceId, tenant_id: payout.organizer_id ?? undefined },
          ),
          payout.listing_id,
        );
        return view(updated);
      },
    );
  }
}
