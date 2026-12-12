import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsBoolean,
  IsIn,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from "class-validator";

const BANK_CODE_RE = /^[A-Za-z0-9_-]{2,32}$/;
const POSITIVE_VND_RE = /^[1-9]\d{0,17}$/;
const FEE_VND_RE = /^(0|[1-9]\d{0,17})$/;

// ===================== Request DTOs =====================

export class UpsertOrganizerBankAccountDto {
  @ApiProperty({ example: "VCB", description: "Mã ngân hàng (2–32 ký tự chữ/số)" })
  @IsString()
  @Matches(BANK_CODE_RE)
  bank_code!: string;

  @ApiProperty({ example: "Vietcombank" })
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  @MaxLength(120)
  bank_name!: string;

  @ApiPropertyOptional({ example: "Chi nhánh Hoàn Kiếm" })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  branch_name?: string;

  @ApiProperty({ example: "CONG TY TNHH SU KIEN ABC" })
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  @MaxLength(120)
  account_holder_name!: string;

  @ApiProperty({
    example: "012345678901",
    description: "Số tài khoản ngân hàng (6–34 ký tự chữ/số; được mã hóa AES-256-GCM)",
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  account_number!: string;

  @ApiPropertyOptional({ example: "0101234567" })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  tax_code?: string;

  @ApiPropertyOptional({ example: "Tài khoản nhận doanh thu chính" })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class UpsertPlatformBankAccountDto {
  @ApiProperty({ example: "VCB" })
  @IsString()
  @Matches(BANK_CODE_RE)
  bank_code!: string;

  @ApiProperty({ example: "Vietcombank" })
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  @MaxLength(120)
  bank_name!: string;

  @ApiPropertyOptional({ example: "Sở giao dịch" })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  branch_name?: string;

  @ApiProperty({ example: "CONG TY CO PHAN VENTIX" })
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  @MaxLength(120)
  account_holder_name!: string;

  @ApiProperty({ example: "990011223344", description: "Số tài khoản nhận quyết toán của sàn" })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  account_number!: string;

  @ApiProperty({ enum: ["VNPAY", "MOMO", "MOCK"], example: "VNPAY" })
  @IsIn(["VNPAY", "MOMO", "MOCK"])
  gateway_provider!: "VNPAY" | "MOMO" | "MOCK";

  @ApiPropertyOptional({
    example: "VNPAY-SANDBOX-****AB12",
    description: "Nhãn hiển thị merchant (không lưu HashSecret)",
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  gateway_merchant_label?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class RecordProviderSettlementDto {
  @ApiProperty({ enum: ["VNPAY", "MOMO", "MOCK"], example: "VNPAY" })
  @IsIn(["VNPAY", "MOMO", "MOCK"])
  provider!: "VNPAY" | "MOMO" | "MOCK";

  @ApiProperty({ example: "1100000", pattern: "^[1-9]\\d{0,17}$" })
  @IsString()
  @Matches(POSITIVE_VND_RE)
  amount_vnd!: string;

  @ApiPropertyOptional({
    example: "11000",
    pattern: "^(0|[1-9]\\d{0,17})$",
    description:
      "Phí cổng (MDR) bị trừ khỏi khoản chuyển về. Hạch toán vào PAYMENT_GATEWAY_FEE_EXPENSE; phải thu của cổng giảm amount_vnd + fee_amount_vnd.",
  })
  @IsOptional()
  @IsString()
  @Matches(FEE_VND_RE)
  fee_amount_vnd?: string;

  @ApiProperty({ example: "VNPAY-SETTLE-20261205-001" })
  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  @MaxLength(120)
  bank_reference!: string;

  @ApiPropertyOptional({ format: "date-time" })
  @IsOptional()
  @IsISO8601()
  period_start?: string;

  @ApiProperty({ format: "date-time" })
  @IsISO8601()
  period_end!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class CreateOrganizerPayoutDto {
  @ApiPropertyOptional({ example: "Đề nghị đối soát sau sự kiện" })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class CreateAdminPayoutDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  event_id!: string;

  @ApiPropertyOptional({
    description:
      "Chỉ ADMIN: bỏ qua điều kiện hết sự kiện / thời gian giữ đối soát (bắt buộc kèm note)",
  })
  @IsOptional()
  @IsBoolean()
  force_before_hold_end?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class OptionalNoteDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class PayoutReasonDto {
  @ApiProperty({ example: "Sai thông tin đối soát", minLength: 3, maxLength: 500 })
  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

export class PayPayoutDto {
  @ApiProperty({ enum: ["MANUAL_BANK", "DEMO_SIMULATED"], example: "MANUAL_BANK" })
  @IsIn(["MANUAL_BANK", "DEMO_SIMULATED"])
  transfer_mode!: "MANUAL_BANK" | "DEMO_SIMULATED";

  @ApiPropertyOptional({
    example: "FT26339000123456",
    description: "Bắt buộc khi transfer_mode=MANUAL_BANK; tùy chọn khi DEMO_SIMULATED",
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  bank_reference?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class SettleClawbackDto {
  @ApiProperty({ example: "95000", pattern: "^[1-9]\\d{0,17}$" })
  @IsString()
  @Matches(POSITIVE_VND_RE)
  amount_vnd!: string;

  @ApiProperty({ example: "FT26339-CLAWBACK-01" })
  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  @MaxLength(120)
  bank_reference!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

// ===================== Response DTOs =====================

export class OrganizerBankAccountResponse {
  @ApiProperty({ format: "uuid" }) id!: string;
  @ApiProperty({ format: "uuid" }) organizer_id!: string;
  @ApiProperty({ type: String, nullable: true, format: "uuid" }) event_id!: string | null;
  @ApiProperty({ enum: ["ORGANIZER_DEFAULT", "EVENT_OVERRIDE"] }) scope!: string;
  @ApiProperty() bank_code!: string;
  @ApiProperty() bank_name!: string;
  @ApiProperty({ type: String, nullable: true }) branch_name!: string | null;
  @ApiProperty() account_holder_name!: string;
  @ApiProperty({ example: "********8901" }) account_number_masked!: string;
  @ApiProperty({ example: "8901" }) account_number_last4!: string;
  @ApiProperty({ type: String, nullable: true }) tax_code!: string | null;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty({ format: "uuid" }) updated_by!: string;
  @ApiProperty({ format: "date-time" }) created_at!: string;
  @ApiProperty({ format: "date-time" }) updated_at!: string;
  @ApiProperty() version!: number;
}

export class OrganizerBankAccountListResponse {
  @ApiProperty({ format: "uuid" }) organizer_id!: string;
  @ApiProperty({ type: OrganizerBankAccountResponse, nullable: true })
  default_account!: OrganizerBankAccountResponse | null;
  @ApiProperty({ type: [OrganizerBankAccountResponse] })
  event_overrides!: OrganizerBankAccountResponse[];
}

export class EventBankAccountResolutionResponse {
  @ApiProperty({ format: "uuid" }) event_id!: string;
  @ApiProperty({ format: "uuid" }) organizer_id!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    enum: ["EVENT_OVERRIDE", "ORGANIZER_DEFAULT"],
  })
  effective_source!: string | null;
  @ApiProperty({ type: OrganizerBankAccountResponse, nullable: true })
  effective_account!: OrganizerBankAccountResponse | null;
  @ApiProperty({ type: OrganizerBankAccountResponse, nullable: true })
  event_override!: OrganizerBankAccountResponse | null;
  @ApiProperty({ type: OrganizerBankAccountResponse, nullable: true })
  organizer_default!: OrganizerBankAccountResponse | null;
}

export class DeleteEventBankAccountResponse {
  @ApiProperty() deleted!: boolean;
  @ApiProperty({ format: "uuid" }) event_id!: string;
}

export class PlatformBankAccountResponse {
  @ApiProperty({ format: "uuid" }) id!: string;
  @ApiProperty() is_active!: boolean;
  @ApiProperty() bank_code!: string;
  @ApiProperty() bank_name!: string;
  @ApiProperty({ type: String, nullable: true }) branch_name!: string | null;
  @ApiProperty() account_holder_name!: string;
  @ApiProperty({ example: "********3344" }) account_number_masked!: string;
  @ApiProperty({ example: "3344" }) account_number_last4!: string;
  @ApiProperty({ enum: ["VNPAY", "MOMO", "MOCK"] }) gateway_provider!: string;
  @ApiProperty({ type: String, nullable: true }) gateway_merchant_label!: string | null;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty({ format: "uuid" }) updated_by!: string;
  @ApiProperty({ format: "date-time" }) created_at!: string;
  @ApiProperty({ format: "date-time" }) updated_at!: string;
  @ApiProperty() version!: number;
}

export class PlatformAccountEnvelopeResponse {
  @ApiProperty({ type: PlatformBankAccountResponse, nullable: true })
  account!: PlatformBankAccountResponse | null;
}

class BankSnapshotDto {
  @ApiProperty() bank_code!: string;
  @ApiProperty() bank_name!: string;
  @ApiProperty({ type: String, nullable: true }) branch_name!: string | null;
  @ApiProperty() account_holder_name!: string;
  @ApiProperty() account_number_masked!: string;
  @ApiProperty() account_number_last4!: string;
  @ApiProperty({ type: String, nullable: true }) tax_code!: string | null;
}

export class PayoutResponse {
  @ApiProperty({ format: "uuid" }) id!: string;
  @ApiProperty({ format: "uuid" }) organizer_id!: string;
  @ApiProperty({ format: "uuid" }) event_id!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: "Tên sự kiện tại thời điểm tạo payout (snapshot)",
  })
  event_title!: string | null;
  @ApiProperty({
    enum: ["PENDING_APPROVAL", "APPROVED", "ON_HOLD", "PAID", "REJECTED", "CANCELLED"],
  })
  status!: string;
  @ApiProperty() ledger_accrued!: boolean;
  @ApiProperty({ example: "110000" }) gross_vnd!: string;
  @ApiProperty({ example: "10000" }) vat_vnd!: string;
  @ApiProperty({ example: "100000" }) net_vnd!: string;
  @ApiProperty({ example: "100000" }) ticket_net_vnd!: string;
  @ApiProperty({ example: "0" }) merch_net_vnd!: string;
  @ApiProperty({ example: 0.05 }) platform_fee_rate!: number;
  @ApiProperty({ example: "5000" }) platform_fee_vnd!: string;
  @ApiProperty({ example: "95000" }) organizer_share_vnd!: string;
  @ApiProperty({ example: "0" }) clawback_deducted_vnd!: string;
  @ApiProperty({ example: "95000" }) payout_amount_vnd!: string;
  @ApiProperty() record_count!: number;
  @ApiProperty({ format: "date-time" }) period_start!: string;
  @ApiProperty({ format: "date-time" }) period_end!: string;
  @ApiProperty({ enum: ["EVENT_OVERRIDE", "ORGANIZER_DEFAULT"] }) bank_account_source!: string;
  @ApiProperty({ type: String, nullable: true, format: "uuid" }) bank_account_id!: string | null;
  @ApiProperty({ type: BankSnapshotDto }) bank_snapshot!: BankSnapshotDto;
  @ApiProperty({ format: "uuid" }) requested_by!: string;
  @ApiProperty({ type: String, nullable: true, format: "uuid" }) approved_by!: string | null;
  @ApiProperty({ type: String, nullable: true, format: "date-time" }) approved_at!: string | null;
  @ApiProperty({ type: String, nullable: true, format: "uuid" }) paid_by!: string | null;
  @ApiProperty({ type: String, nullable: true, format: "date-time" }) paid_at!: string | null;
  @ApiProperty({ type: String, nullable: true }) bank_reference!: string | null;
  @ApiProperty({ type: String, nullable: true, enum: ["MANUAL_BANK", "DEMO_SIMULATED"] })
  transfer_mode!: string | null;
  @ApiProperty({ type: String, nullable: true }) hold_reason!: string | null;
  @ApiProperty({ type: String, nullable: true }) rejection_reason!: string | null;
  @ApiProperty({ type: String, nullable: true }) cancellation_reason!: string | null;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty({ format: "date-time" }) created_at!: string;
  @ApiProperty({ format: "date-time" }) updated_at!: string;
  @ApiProperty() version!: number;
}

class PayoutItemResponse {
  @ApiProperty({ format: "uuid" }) id!: string;
  @ApiProperty({ format: "uuid" }) revenue_record_id!: string;
  @ApiProperty({ format: "uuid" }) order_id!: string;
  @ApiProperty({ enum: ["TICKET", "MERCH"] }) category!: string;
  @ApiProperty() gross_vnd!: string;
  @ApiProperty() net_vnd!: string;
  @ApiProperty() vat_vnd!: string;
  @ApiProperty() platform_fee_vnd!: string;
  @ApiProperty() organizer_share_vnd!: string;
  @ApiProperty({ format: "date-time" }) created_at!: string;
}

class PayoutClawbackOffsetResponse {
  @ApiProperty({ format: "uuid" }) id!: string;
  @ApiProperty({ format: "uuid" }) clawback_id!: string;
  @ApiProperty({ enum: ["RESERVED", "APPLIED", "RELEASED"] }) status!: string;
  @ApiProperty() amount_vnd!: string;
  @ApiProperty({ format: "date-time" }) created_at!: string;
}

export class PayoutDetailResponse extends PayoutResponse {
  @ApiProperty({ type: [PayoutItemResponse] }) items!: PayoutItemResponse[];
  @ApiProperty({ type: [PayoutClawbackOffsetResponse] })
  clawback_offsets!: PayoutClawbackOffsetResponse[];
}

export class PayoutPageResponse {
  @ApiProperty({ type: [PayoutResponse] }) items!: PayoutResponse[];
  @ApiProperty({ type: String, nullable: true, format: "uuid" }) next_cursor!: string | null;
}

export class PayoutBankDetailsResponse {
  @ApiProperty({ format: "uuid" }) payout_id!: string;
  @ApiProperty({ format: "uuid" }) organizer_id!: string;
  @ApiProperty({ format: "uuid" }) event_id!: string;
  @ApiProperty() status!: string;
  @ApiProperty() payout_amount_vnd!: string;
  @ApiProperty() bank_code!: string;
  @ApiProperty() bank_name!: string;
  @ApiProperty({ type: String, nullable: true }) branch_name!: string | null;
  @ApiProperty() account_holder_name!: string;
  @ApiProperty({ description: "Số tài khoản giải mã đầy đủ; truy cập này được ghi AuditRecorded" })
  account_number!: string;
  @ApiProperty() account_number_masked!: string;
  @ApiProperty({ type: String, nullable: true }) tax_code!: string | null;
}

class UnsettledBreakdownDto {
  @ApiProperty() record_count!: number;
  @ApiProperty() gross_vnd!: string;
  @ApiProperty() vat_vnd!: string;
  @ApiProperty() net_vnd!: string;
  @ApiProperty() ticket_net_vnd!: string;
  @ApiProperty() merch_net_vnd!: string;
  @ApiProperty() platform_fee_rate!: number;
  @ApiProperty() estimated_platform_fee_vnd!: string;
  @ApiProperty() estimated_organizer_share_vnd!: string;
}

export class EventPayoutSummaryResponse {
  @ApiProperty({ format: "uuid" }) event_id!: string;
  @ApiProperty({ format: "uuid" }) organizer_id!: string;
  @ApiProperty() title!: string;
  @ApiProperty({ enum: ["APPROVED", "CANCELLED"] }) event_status!: string;
  @ApiProperty({ type: String, nullable: true, format: "date-time" }) end_at!: string | null;
  @ApiProperty({ type: String, nullable: true, format: "date-time" })
  payout_eligible_at!: string | null;
  @ApiProperty() eligible_now!: boolean;
  @ApiProperty({
    type: String,
    nullable: true,
    enum: [
      "EVENT_CANCELLED",
      "ACTIVE_PAYOUT_EXISTS",
      "NO_BANK_ACCOUNT",
      "NO_UNSETTLED_REVENUE",
      "EVENT_NOT_ENDED",
      "HOLD_PERIOD_ACTIVE",
    ],
  })
  ineligible_reason!: string | null;
  @ApiProperty({ type: String, nullable: true, format: "uuid" }) active_payout_id!: string | null;
  @ApiProperty({ type: String, nullable: true }) active_payout_status!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    enum: ["EVENT_OVERRIDE", "ORGANIZER_DEFAULT"],
  })
  effective_bank_source!: string | null;
  @ApiProperty({ type: OrganizerBankAccountResponse, nullable: true })
  effective_bank_account!: OrganizerBankAccountResponse | null;
  @ApiProperty({ type: UnsettledBreakdownDto }) unsettled!: UnsettledBreakdownDto;
  @ApiProperty() open_clawback_available_vnd!: string;
  @ApiProperty() total_paid_vnd!: string;
  @ApiProperty() total_pending_vnd!: string;
}

export class ProviderSettlementResponse {
  @ApiProperty({ format: "uuid" }) id!: string;
  @ApiProperty({ enum: ["VNPAY", "MOMO", "MOCK"] }) provider!: string;
  @ApiProperty({ format: "uuid" }) platform_account_id!: string;
  @ApiProperty({ type: Object, additionalProperties: true })
  platform_account_snapshot!: Record<string, unknown>;
  @ApiProperty() amount_vnd!: string;
  @ApiProperty({ description: "Phí cổng (MDR), 0 nếu không có" }) fee_amount_vnd!: string;
  @ApiProperty() bank_reference!: string;
  @ApiProperty({ type: String, nullable: true, format: "date-time" }) period_start!: string | null;
  @ApiProperty({ format: "date-time" }) period_end!: string;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty({ format: "uuid" }) recorded_by!: string;
  @ApiProperty({ format: "date-time" }) created_at!: string;
}

export class FinanceDiscrepancyResponse {
  @ApiProperty({ format: "uuid" }) id!: string;
  @ApiProperty({ enum: ["REFUND_AMOUNT_MISMATCH"] }) kind!: string;
  @ApiProperty({ example: "order" }) resource_type!: string;
  @ApiProperty({ format: "uuid" }) resource_id!: string;
  @ApiProperty({ type: String, nullable: true, description: "Số tiền kỳ vọng (VND)" })
  expected_vnd!: string | null;
  @ApiProperty({ type: String, nullable: true, description: "Số tiền nhận được (VND)" })
  received_vnd!: string | null;
  @ApiProperty({ type: Object, additionalProperties: true }) details!: Record<string, unknown>;
  @ApiProperty({ format: "date-time" }) created_at!: string;
}

export class FinanceDiscrepancyPageResponse {
  @ApiProperty({ type: [FinanceDiscrepancyResponse] }) items!: FinanceDiscrepancyResponse[];
  @ApiProperty({ type: String, nullable: true, format: "uuid" }) next_cursor!: string | null;
}

export class ProviderSettlementPageResponse {
  @ApiProperty({ type: [ProviderSettlementResponse] }) items!: ProviderSettlementResponse[];
  @ApiProperty({ type: String, nullable: true, format: "uuid" }) next_cursor!: string | null;
}

export class ClawbackResponse {
  @ApiProperty({ format: "uuid" }) id!: string;
  @ApiProperty({ format: "uuid" }) organizer_id!: string;
  @ApiProperty({ format: "uuid" }) event_id!: string;
  @ApiProperty({ format: "uuid" }) order_id!: string;
  @ApiProperty({ format: "uuid" }) payout_id!: string;
  @ApiProperty({ format: "uuid" }) refund_id!: string;
  @ApiProperty() amount_vnd!: string;
  @ApiProperty() settled_vnd!: string;
  @ApiProperty() reserved_vnd!: string;
  @ApiProperty() outstanding_vnd!: string;
  @ApiProperty() available_to_settle_vnd!: string;
  @ApiProperty() platform_fee_reversed_vnd!: string;
  @ApiProperty({ enum: ["OPEN", "PARTIALLY_SETTLED", "SETTLED"] }) status!: string;
  @ApiProperty({ format: "date-time" }) created_at!: string;
  @ApiProperty({ format: "date-time" }) updated_at!: string;
  @ApiProperty() version!: number;
}

export class ClawbackPageResponse {
  @ApiProperty({ type: [ClawbackResponse] }) items!: ClawbackResponse[];
  @ApiProperty({ type: String, nullable: true, format: "uuid" }) next_cursor!: string | null;
}

class AdminOverviewConfigDto {
  @ApiProperty() platform_fee_rate!: number;
  @ApiProperty() payout_hold_hours!: number;
  @ApiProperty() vat_rate_ticket!: number;
  @ApiProperty() vat_rate_merch!: number;
  @ApiProperty() bank_encryption_configured!: boolean;
}

class ProviderReceivableBalanceDto {
  @ApiProperty({ enum: ["VNPAY", "MOMO", "MOCK"] }) provider!: string;
  @ApiProperty() balance_vnd!: string;
}

class AdminOverviewLedgerDto {
  @ApiProperty() provider_receivable_vnd!: string;
  @ApiProperty({ type: [ProviderReceivableBalanceDto] })
  provider_receivable_by_provider!: ProviderReceivableBalanceDto[];
  @ApiProperty({ description: "Phải thu cũ chưa gán cổng (trước ADR-0030)" })
  provider_receivable_unallocated_vnd!: string;
  @ApiProperty({ description: "Chi phí cổng thanh toán (MDR) đã ghi nhận" })
  payment_gateway_fee_expense_vnd!: string;
  @ApiProperty() platform_cash_vnd!: string;
  @ApiProperty() unallocated_revenue_ticket_vnd!: string;
  @ApiProperty() unallocated_revenue_merch_vnd!: string;
  @ApiProperty() unallocated_net_revenue_vnd!: string;
  @ApiProperty() vat_payable_ticket_vnd!: string;
  @ApiProperty() vat_payable_merch_vnd!: string;
  @ApiProperty() vat_payable_total_vnd!: string;
  @ApiProperty() platform_fee_revenue_vnd!: string;
  @ApiProperty() organizer_payable_vnd!: string;
  @ApiProperty() organizer_clawback_vnd!: string;
  @ApiProperty({ description: "Công nợ phải trả người bán resale" }) seller_payable_vnd!: string;
  @ApiProperty({
    description:
      "Tiền payout bị từ chối, chờ xử lý ngoài hệ thống (trả lại người bán hoặc sung công)",
  })
  unclaimed_seller_funds_vnd!: string;
  @ApiProperty({ description: "Thu nhập khác của sàn (tiền payout bị từ chối được sung công)" })
  platform_other_income_vnd!: string;
}

class AdminOverviewUnsettledDto {
  @ApiProperty() event_count!: number;
  @ApiProperty() record_count!: number;
  @ApiProperty() gross_vnd!: string;
  @ApiProperty() vat_vnd!: string;
  @ApiProperty() net_vnd!: string;
  @ApiProperty() estimated_platform_fee_vnd!: string;
  @ApiProperty() estimated_organizer_share_vnd!: string;
}

class AdminOverviewPayoutBucketDto {
  @ApiProperty() status!: string;
  @ApiProperty() count!: number;
  @ApiProperty() gross_vnd!: string;
  @ApiProperty() net_vnd!: string;
  @ApiProperty() platform_fee_vnd!: string;
  @ApiProperty() organizer_share_vnd!: string;
  @ApiProperty() clawback_deducted_vnd!: string;
  @ApiProperty() payout_amount_vnd!: string;
}

class AdminOverviewClawbackSummaryDto {
  @ApiProperty() open_count!: number;
  @ApiProperty() outstanding_vnd!: string;
  @ApiProperty() reserved_vnd!: string;
  @ApiProperty() available_vnd!: string;
}

export class AdminFinanceOverviewResponse {
  @ApiProperty({ type: AdminOverviewConfigDto }) config!: AdminOverviewConfigDto;
  @ApiProperty({ type: PlatformBankAccountResponse, nullable: true })
  platform_account!: PlatformBankAccountResponse | null;
  @ApiProperty({ type: AdminOverviewLedgerDto }) ledger!: AdminOverviewLedgerDto;
  @ApiProperty({ type: AdminOverviewUnsettledDto })
  unsettled_revenue!: AdminOverviewUnsettledDto;
  @ApiProperty({ type: [AdminOverviewPayoutBucketDto] })
  payouts_by_status!: AdminOverviewPayoutBucketDto[];
  @ApiProperty({ type: AdminOverviewClawbackSummaryDto })
  open_clawbacks!: AdminOverviewClawbackSummaryDto;
}

class AdminFinanceEventRowDto {
  @ApiProperty({ format: "uuid" }) event_id!: string;
  @ApiProperty({ format: "uuid" }) organizer_id!: string;
  @ApiProperty() title!: string;
  @ApiProperty({ enum: ["APPROVED", "CANCELLED"] }) status!: string;
  @ApiProperty({ type: String, nullable: true, format: "date-time" }) start_at!: string | null;
  @ApiProperty({ type: String, nullable: true, format: "date-time" }) end_at!: string | null;
  @ApiProperty({ type: String, nullable: true, format: "date-time" }) cancelled_at!: string | null;
  @ApiProperty() has_bank_account!: boolean;
  @ApiProperty({
    type: String,
    nullable: true,
    enum: ["EVENT_OVERRIDE", "ORGANIZER_DEFAULT"],
  })
  bank_account_source!: string | null;
  @ApiProperty({ type: String, nullable: true }) bank_account_masked!: string | null;
  @ApiProperty() gross_vnd!: string;
  @ApiProperty() vat_vnd!: string;
  @ApiProperty() net_vnd!: string;
  @ApiProperty() unsettled_net_vnd!: string;
  @ApiProperty() unsettled_record_count!: number;
  @ApiProperty() paid_payout_vnd!: string;
  @ApiProperty({ type: String, nullable: true, format: "uuid" }) active_payout_id!: string | null;
  @ApiProperty({ type: String, nullable: true }) active_payout_status!: string | null;
}

export class AdminFinanceEventsPageResponse {
  @ApiProperty({ type: [AdminFinanceEventRowDto] }) items!: AdminFinanceEventRowDto[];
  @ApiProperty({ type: String, nullable: true, format: "uuid" }) next_cursor!: string | null;
}

export class LedgerAccountBalanceResponse {
  @ApiProperty({ example: "PROVIDER_RECEIVABLE" }) account!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: "Chỉ có với PROVIDER_RECEIVABLE; null = chưa phân bổ cổng",
  })
  provider!: string | null;
  @ApiProperty({ description: "Tổng Nợ (VND)" }) debit_vnd!: string;
  @ApiProperty({ description: "Tổng Có (VND)" }) credit_vnd!: string;
  @ApiProperty({ description: "Nợ − Có (VND, có thể âm)" }) net_vnd!: string;
}
export class LedgerTrialBalanceResponse {
  @ApiProperty({ type: [LedgerAccountBalanceResponse] }) accounts!: LedgerAccountBalanceResponse[];
  @ApiProperty() total_debit_vnd!: string;
  @ApiProperty() total_credit_vnd!: string;
  @ApiProperty({ description: "true khi tổng Nợ = tổng Có trên toàn sổ cái" }) balanced!: boolean;
  @ApiProperty() entry_count!: number;
  @ApiProperty({
    type: Number,
    description: "Số giao dịch sổ cái mất cân (luôn 0 nếu trigger hoạt động)",
  })
  unbalanced_transactions!: number;
}
export class LedgerEntryResponse {
  @ApiProperty({ format: "uuid" }) id!: string;
  @ApiProperty({ format: "uuid" }) txn_id!: string;
  @ApiProperty({ example: "SALE" }) kind!: string;
  @ApiProperty() account!: string;
  @ApiProperty({ type: String, nullable: true }) provider!: string | null;
  @ApiProperty() debit_vnd!: string;
  @ApiProperty() credit_vnd!: string;
  @ApiProperty({ example: "ORDER" }) ref_type!: string;
  @ApiProperty({ format: "uuid" }) ref_id!: string;
  @ApiProperty({ format: "date-time" }) created_at!: string;
}
export class LedgerEntryPageResponse {
  @ApiProperty({ type: [LedgerEntryResponse] }) items!: LedgerEntryResponse[];
  @ApiProperty({ type: String, nullable: true, format: "uuid" }) next_cursor!: string | null;
  @ApiProperty({ description: "Tổng Nợ − tổng Có của các dòng trả về trong trang này" })
  page_net_vnd!: string;
}
