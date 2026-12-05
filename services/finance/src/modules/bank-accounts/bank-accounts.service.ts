import { Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { AuthUser, assertSameOrganizer } from "@ticketing/auth-guard";
import { ProblemException } from "@ticketing/common";
import { newMessage } from "@ticketing/event-contracts";
import { OutboxService, SqlExecutor } from "@ticketing/outbox-inbox";
import { BankAccountCrypto } from "../crypto/bank-account.crypto";
import { FinanceRepository } from "../finance.repository";

export interface UpsertOrganizerBankAccountInput {
  bank_code: string;
  bank_name: string;
  branch_name?: string;
  account_holder_name: string;
  account_number: string;
  tax_code?: string;
  note?: string;
}

export interface UpsertPlatformBankAccountInput {
  bank_code: string;
  bank_name: string;
  branch_name?: string;
  account_holder_name: string;
  account_number: string;
  gateway_provider: "VNPAY" | "MOMO" | "MOCK";
  gateway_merchant_label?: string;
  note?: string;
}

export interface OrganizerBankAccountRow {
  id: string;
  organizer_id: string;
  event_id: string | null;
  bank_code: string;
  bank_name: string;
  branch_name: string | null;
  account_holder_name: string;
  account_number_enc: Buffer;
  account_number_last4: string;
  account_number_masked: string;
  key_id: string;
  tax_code: string | null;
  note: string | null;
  updated_by: string;
  created_at: Date;
  updated_at: Date;
  version: number;
}

export interface PlatformBankAccountRow {
  id: string;
  is_active: boolean;
  bank_code: string;
  bank_name: string;
  branch_name: string | null;
  account_holder_name: string;
  account_number_enc: Buffer;
  account_number_last4: string;
  account_number_masked: string;
  key_id: string;
  gateway_provider: "VNPAY" | "MOMO" | "MOCK";
  gateway_merchant_label: string | null;
  note: string | null;
  updated_by: string;
  created_at: Date;
  updated_at: Date;
  version: number;
}

export interface OrganizerBankAccountView {
  id: string;
  organizer_id: string;
  event_id: string | null;
  scope: "ORGANIZER_DEFAULT" | "EVENT_OVERRIDE";
  bank_code: string;
  bank_name: string;
  branch_name: string | null;
  account_holder_name: string;
  account_number_masked: string;
  account_number_last4: string;
  tax_code: string | null;
  note: string | null;
  updated_by: string;
  created_at: string;
  updated_at: string;
  version: number;
}

export interface PlatformBankAccountView {
  id: string;
  is_active: boolean;
  bank_code: string;
  bank_name: string;
  branch_name: string | null;
  account_holder_name: string;
  account_number_masked: string;
  account_number_last4: string;
  gateway_provider: "VNPAY" | "MOMO" | "MOCK";
  gateway_merchant_label: string | null;
  note: string | null;
  updated_by: string;
  created_at: string;
  updated_at: string;
  version: number;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function toOrganizerBankView(row: OrganizerBankAccountRow): OrganizerBankAccountView {
  return {
    id: row.id,
    organizer_id: row.organizer_id,
    event_id: row.event_id,
    scope: row.event_id ? "EVENT_OVERRIDE" : "ORGANIZER_DEFAULT",
    bank_code: row.bank_code,
    bank_name: row.bank_name,
    branch_name: row.branch_name,
    account_holder_name: row.account_holder_name,
    account_number_masked: row.account_number_masked,
    account_number_last4: row.account_number_last4,
    tax_code: row.tax_code,
    note: row.note,
    updated_by: row.updated_by,
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
    version: row.version,
  };
}

export function toPlatformBankView(row: PlatformBankAccountRow): PlatformBankAccountView {
  return {
    id: row.id,
    is_active: row.is_active,
    bank_code: row.bank_code,
    bank_name: row.bank_name,
    branch_name: row.branch_name,
    account_holder_name: row.account_holder_name,
    account_number_masked: row.account_number_masked,
    account_number_last4: row.account_number_last4,
    gateway_provider: row.gateway_provider,
    gateway_merchant_label: row.gateway_merchant_label,
    note: row.note,
    updated_by: row.updated_by,
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
    version: row.version,
  };
}

function cleanOptional(value: string | undefined): string | null {
  if (value === undefined) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

@Injectable()
export class BankAccountsService {
  private readonly outbox = new OutboxService();

  constructor(
    private readonly repo: FinanceRepository,
    private readonly crypto: BankAccountCrypto,
  ) {}

  private requireOrganizerTenant(user: AuthUser): string {
    if (!user.organizerId || !UUID_RE.test(user.organizerId)) {
      throw new ProblemException("FORBIDDEN", 403, "JWT không có organizer_id hợp lệ");
    }
    return user.organizerId;
  }

  private auditMasked(row: OrganizerBankAccountRow | PlatformBankAccountRow) {
    return {
      id: row.id,
      bank_code: row.bank_code,
      bank_name: row.bank_name,
      branch_name: row.branch_name,
      account_holder_name: row.account_holder_name,
      account_number_masked: row.account_number_masked,
      account_number_last4: row.account_number_last4,
      key_id: row.key_id,
      version: row.version,
      ...("event_id" in row ? { organizer_id: row.organizer_id, event_id: row.event_id } : {}),
      ...("gateway_provider" in row
        ? {
            gateway_provider: row.gateway_provider,
            gateway_merchant_label: row.gateway_merchant_label,
          }
        : {}),
    };
  }

  async listOrganizerAccounts(
    user: AuthUser,
    organizerIdParam?: string,
  ): Promise<{
    organizer_id: string;
    default_account: OrganizerBankAccountView | null;
    event_overrides: OrganizerBankAccountView[];
  }> {
    let organizerId: string;
    if (user.roles.includes("ADMIN")) {
      if (!organizerIdParam || !UUID_RE.test(organizerIdParam)) {
        throw new ProblemException("INVALID_ORGANIZER_ID", 400, "Admin cần truyền organizer_id");
      }
      organizerId = organizerIdParam;
    } else {
      organizerId = this.requireOrganizerTenant(user);
      if (organizerIdParam && organizerIdParam.toLowerCase() !== organizerId.toLowerCase()) {
        throw new ProblemException("FORBIDDEN", 403, "Không được truy cập tài khoản tổ chức khác");
      }
    }

    const { rows } = await this.repo.pool.query<OrganizerBankAccountRow>(
      `SELECT * FROM organizer_payout_accounts
      WHERE organizer_id=$1::uuid
      ORDER BY (event_id IS NOT NULL), created_at DESC, id DESC`,
      [organizerId],
    );
    const defaultRow = rows.find((r) => r.event_id === null) ?? null;
    const overrides = rows.filter((r) => r.event_id !== null);
    return {
      organizer_id: organizerId,
      default_account: defaultRow ? toOrganizerBankView(defaultRow) : null,
      event_overrides: overrides.map(toOrganizerBankView),
    };
  }

  async upsertOrganizerDefaultAccount(
    user: AuthUser,
    input: UpsertOrganizerBankAccountInput,
    traceId?: string,
  ): Promise<OrganizerBankAccountView> {
    const organizerId = this.requireOrganizerTenant(user);
    return this.upsertOrganizerAccount(organizerId, null, user, input, traceId);
  }

  async getEventPayoutAccount(
    eventId: string,
    user: AuthUser,
  ): Promise<{
    event_id: string;
    organizer_id: string;
    effective_source: "EVENT_OVERRIDE" | "ORGANIZER_DEFAULT" | null;
    effective_account: OrganizerBankAccountView | null;
    event_override: OrganizerBankAccountView | null;
    organizer_default: OrganizerBankAccountView | null;
  }> {
    return this.repo.db.transaction(async (exec) => {
      await exec.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const [event] = await exec.query<{ organizer_id: string }>(
        "SELECT organizer_id FROM events_ref WHERE event_id=$1::uuid",
        [eventId],
      );
      if (!event) {
        throw new ProblemException("EVENT_NOT_FOUND", 404, "Sự kiện chưa có trong finance");
      }
      if (!user.roles.includes("ADMIN")) assertSameOrganizer(user, event.organizer_id);

      const rows = await exec.query<OrganizerBankAccountRow>(
        `SELECT * FROM organizer_payout_accounts
        WHERE organizer_id=$1::uuid AND (event_id IS NULL OR event_id=$2::uuid)`,
        [event.organizer_id, eventId],
      );
      const override = rows.find((r) => r.event_id === eventId) ?? null;
      const orgDefault = rows.find((r) => r.event_id === null) ?? null;
      const effective = override ?? orgDefault;
      return {
        event_id: eventId,
        organizer_id: event.organizer_id,
        effective_source: override ? "EVENT_OVERRIDE" : orgDefault ? "ORGANIZER_DEFAULT" : null,
        effective_account: effective ? toOrganizerBankView(effective) : null,
        event_override: override ? toOrganizerBankView(override) : null,
        organizer_default: orgDefault ? toOrganizerBankView(orgDefault) : null,
      };
    });
  }

  async upsertEventPayoutAccount(
    eventId: string,
    user: AuthUser,
    input: UpsertOrganizerBankAccountInput,
    traceId?: string,
  ): Promise<OrganizerBankAccountView> {
    const organizerId = this.requireOrganizerTenant(user);
    return this.upsertOrganizerAccount(organizerId, eventId, user, input, traceId);
  }

  async deleteEventPayoutAccount(
    eventId: string,
    user: AuthUser,
    traceId?: string,
  ): Promise<{ deleted: boolean; event_id: string }> {
    const organizerId = this.requireOrganizerTenant(user);
    return this.repo.db.transaction(async (exec) => {
      await exec.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 406))", [
        `finance:org:${organizerId.toLowerCase()}`,
      ]);
      const [event] = await exec.query<{ organizer_id: string }>(
        "SELECT organizer_id FROM events_ref WHERE event_id=$1::uuid",
        [eventId],
      );
      if (!event) {
        throw new ProblemException("EVENT_NOT_FOUND", 404, "Sự kiện chưa có trong finance");
      }
      assertSameOrganizer(user, event.organizer_id);

      const [existing] = await exec.query<OrganizerBankAccountRow>(
        "SELECT * FROM organizer_payout_accounts WHERE organizer_id=$1::uuid AND event_id=$2::uuid FOR UPDATE",
        [organizerId, eventId],
      );
      if (!existing) return { deleted: false, event_id: eventId };

      await exec.query("DELETE FROM organizer_payout_accounts WHERE id=$1::uuid RETURNING id", [
        existing.id,
      ]);
      await this.outbox.add(
        exec,
        newMessage(
          "AuditRecorded",
          {
            actor_id: user.userId,
            action: "ORGANIZER_EVENT_BANK_ACCOUNT_DELETED",
            resource_type: "organizer_payout_account",
            resource_id: existing.id,
            before_state: this.auditMasked(existing),
            after_state: null,
          },
          { trace_id: traceId, tenant_id: organizerId },
        ),
        existing.id,
      );
      return { deleted: true, event_id: eventId };
    });
  }

  private async upsertOrganizerAccount(
    organizerId: string,
    eventId: string | null,
    user: AuthUser,
    input: UpsertOrganizerBankAccountInput,
    traceId?: string,
  ): Promise<OrganizerBankAccountView> {
    const normalized = this.crypto.normalizeAccountNumber(input.account_number);
    const { last4, masked } = this.crypto.maskAccountNumber(normalized);
    const aadContext = [
      "organizer",
      organizerId.toLowerCase(),
      eventId?.toLowerCase() ?? "default",
    ];
    const encrypted = this.crypto.encrypt(aadContext, normalized);

    return this.repo.db.transaction(async (exec) => {
      await exec.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 406))", [
        `finance:org:${organizerId.toLowerCase()}`,
      ]);
      if (eventId) {
        const [event] = await exec.query<{ organizer_id: string }>(
          "SELECT organizer_id FROM events_ref WHERE event_id=$1::uuid",
          [eventId],
        );
        if (!event) {
          throw new ProblemException("EVENT_NOT_FOUND", 404, "Sự kiện chưa có trong finance");
        }
        assertSameOrganizer(user, event.organizer_id);
      }

      const [existing] = await exec.query<OrganizerBankAccountRow>(
        eventId
          ? "SELECT * FROM organizer_payout_accounts WHERE organizer_id=$1::uuid AND event_id=$2::uuid FOR UPDATE"
          : "SELECT * FROM organizer_payout_accounts WHERE organizer_id=$1::uuid AND event_id IS NULL FOR UPDATE",
        eventId ? [organizerId, eventId] : [organizerId],
      );

      let saved: OrganizerBankAccountRow;
      if (existing) {
        [saved] = await exec.query<OrganizerBankAccountRow>(
          `UPDATE organizer_payout_accounts
          SET bank_code=$2, bank_name=$3, branch_name=$4, account_holder_name=$5,
              account_number_enc=$6, account_number_last4=$7, account_number_masked=$8,
              key_id=$9, tax_code=$10, note=$11, updated_by=$12::uuid,
              updated_at=now(), version=version+1
          WHERE id=$1::uuid AND version=$13
          RETURNING *`,
          [
            existing.id,
            input.bank_code.trim().toUpperCase(),
            input.bank_name.trim(),
            cleanOptional(input.branch_name),
            input.account_holder_name.trim(),
            encrypted.ciphertext,
            last4,
            masked,
            encrypted.keyId,
            cleanOptional(input.tax_code),
            cleanOptional(input.note),
            user.userId,
            existing.version,
          ],
        );
      } else {
        const id = randomUUID();
        [saved] = await exec.query<OrganizerBankAccountRow>(
          `INSERT INTO organizer_payout_accounts (
            id, organizer_id, event_id, bank_code, bank_name, branch_name,
            account_holder_name, account_number_enc, account_number_last4,
            account_number_masked, key_id, tax_code, note, updated_by
          ) VALUES (
            $1::uuid, $2::uuid, $3::uuid, $4, $5, $6,
            $7, $8, $9, $10, $11, $12, $13, $14::uuid
          ) RETURNING *`,
          [
            id,
            organizerId,
            eventId,
            input.bank_code.trim().toUpperCase(),
            input.bank_name.trim(),
            cleanOptional(input.branch_name),
            input.account_holder_name.trim(),
            encrypted.ciphertext,
            last4,
            masked,
            encrypted.keyId,
            cleanOptional(input.tax_code),
            cleanOptional(input.note),
            user.userId,
          ],
        );
      }

      await this.outbox.add(
        exec,
        newMessage(
          "AuditRecorded",
          {
            actor_id: user.userId,
            action: eventId
              ? "ORGANIZER_EVENT_BANK_ACCOUNT_UPSERTED"
              : "ORGANIZER_DEFAULT_BANK_ACCOUNT_UPSERTED",
            resource_type: "organizer_payout_account",
            resource_id: saved.id,
            before_state: existing ? this.auditMasked(existing) : null,
            after_state: this.auditMasked(saved),
          },
          { trace_id: traceId, tenant_id: organizerId },
        ),
        saved.id,
      );
      return toOrganizerBankView(saved);
    });
  }

  async resolveEffectiveForEvent(
    exec: SqlExecutor,
    organizerId: string,
    eventId: string,
  ): Promise<{
    source: "EVENT_OVERRIDE" | "ORGANIZER_DEFAULT";
    row: OrganizerBankAccountRow;
    plaintextAccountNumber: string;
  } | null> {
    const rows = await exec.query<OrganizerBankAccountRow>(
      `SELECT * FROM organizer_payout_accounts
      WHERE organizer_id=$1::uuid AND (event_id=$2::uuid OR event_id IS NULL)`,
      [organizerId, eventId],
    );
    const override = rows.find((r) => r.event_id === eventId);
    const chosen = override ?? rows.find((r) => r.event_id === null);
    if (!chosen) return null;
    const aadContext = [
      "organizer",
      chosen.organizer_id.toLowerCase(),
      chosen.event_id?.toLowerCase() ?? "default",
    ];
    const plaintextAccountNumber = this.crypto.decrypt(
      aadContext,
      chosen.key_id,
      chosen.account_number_enc,
    );
    return {
      source: override ? "EVENT_OVERRIDE" : "ORGANIZER_DEFAULT",
      row: chosen,
      plaintextAccountNumber,
    };
  }

  async getPlatformAccount(): Promise<PlatformBankAccountView | null> {
    const { rows } = await this.repo.pool.query<PlatformBankAccountRow>(
      "SELECT * FROM platform_settlement_accounts WHERE is_active=true LIMIT 1",
    );
    return rows[0] ? toPlatformBankView(rows[0]) : null;
  }

  async upsertPlatformAccount(
    user: AuthUser,
    input: UpsertPlatformBankAccountInput,
    traceId?: string,
  ): Promise<PlatformBankAccountView> {
    const normalized = this.crypto.normalizeAccountNumber(input.account_number);
    const { last4, masked } = this.crypto.maskAccountNumber(normalized);
    const newId = randomUUID();
    const encrypted = this.crypto.encrypt(["platform", newId.toLowerCase()], normalized);

    return this.repo.db.transaction(async (exec) => {
      await exec.query("SELECT pg_advisory_xact_lock(406, 1)");
      const [previous] = await exec.query<PlatformBankAccountRow>(
        "SELECT * FROM platform_settlement_accounts WHERE is_active=true FOR UPDATE",
      );
      if (previous) {
        await exec.query(
          "UPDATE platform_settlement_accounts SET is_active=false, updated_at=now(), version=version+1 WHERE id=$1::uuid RETURNING id",
          [previous.id],
        );
      }
      const [saved] = await exec.query<PlatformBankAccountRow>(
        `INSERT INTO platform_settlement_accounts (
          id, is_active, bank_code, bank_name, branch_name, account_holder_name,
          account_number_enc, account_number_last4, account_number_masked, key_id,
          gateway_provider, gateway_merchant_label, note, updated_by
        ) VALUES (
          $1::uuid, true, $2, $3, $4, $5,
          $6, $7, $8, $9,
          $10, $11, $12, $13::uuid
        ) RETURNING *`,
        [
          newId,
          input.bank_code.trim().toUpperCase(),
          input.bank_name.trim(),
          cleanOptional(input.branch_name),
          input.account_holder_name.trim(),
          encrypted.ciphertext,
          last4,
          masked,
          encrypted.keyId,
          input.gateway_provider,
          cleanOptional(input.gateway_merchant_label),
          cleanOptional(input.note),
          user.userId,
        ],
      );

      await this.outbox.add(
        exec,
        newMessage(
          "AuditRecorded",
          {
            actor_id: user.userId,
            action: "PLATFORM_SETTLEMENT_ACCOUNT_UPDATED",
            resource_type: "platform_settlement_account",
            resource_id: saved.id,
            before_state: previous ? this.auditMasked(previous) : null,
            after_state: this.auditMasked(saved),
          },
          { trace_id: traceId },
        ),
        saved.id,
      );
      return toPlatformBankView(saved);
    });
  }
}
