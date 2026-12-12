import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import { AuthUser, CurrentUser, Roles } from "@ticketing/auth-guard";
import { ProblemException } from "@ticketing/common";
import { BankAccountsService } from "./bank-accounts/bank-accounts.service";
import {
  AdminFinanceEventsPageResponse,
  AdminFinanceOverviewResponse,
  ClawbackPageResponse,
  ClawbackResponse,
  CreateAdminPayoutDto,
  CreateOrganizerPayoutDto,
  DeleteEventBankAccountResponse,
  EventBankAccountResolutionResponse,
  EventPayoutSummaryResponse,
  OptionalNoteDto,
  OrganizerBankAccountListResponse,
  OrganizerBankAccountResponse,
  PayoutBankDetailsResponse,
  PayoutDetailResponse,
  PayoutPageResponse,
  PayoutReasonDto,
  PayoutResponse,
  PayPayoutDto,
  PlatformAccountEnvelopeResponse,
  PlatformBankAccountResponse,
  FinanceDiscrepancyPageResponse,
  LedgerEntryPageResponse,
  LedgerTrialBalanceResponse,
  ProviderSettlementPageResponse,
  ProviderSettlementResponse,
  RecordProviderSettlementDto,
  SettleClawbackDto,
  UpsertOrganizerBankAccountDto,
  UpsertPlatformBankAccountDto,
} from "./payout-treasury.dto";
import { PayoutsService } from "./payouts/payouts.service";
import { TreasuryService } from "./treasury/treasury.service";

function parseLimit(limit = "50"): number {
  if (
    typeof limit !== "string" ||
    !/^\d+$/.test(limit) ||
    Number(limit) < 1 ||
    Number(limit) > 200
  ) {
    throw new ProblemException("INVALID_LIMIT", 400, "Limit phải từ 1 đến 200");
  }
  return Number(limit);
}

@ApiBearerAuth()
@ApiResponse({ status: 401, description: "JWT thiếu hoặc không hợp lệ (problem+json)" })
@ApiResponse({ status: 403, description: "Sai role hoặc tenant (problem+json)" })
@Controller()
export class PayoutTreasuryController {
  constructor(
    private readonly bankAccounts: BankAccountsService,
    private readonly treasury: TreasuryService,
    private readonly payouts: PayoutsService,
  ) {}

  // ===================== Organizer Bank Accounts =====================

  @Get("organizer/payout-accounts")
  @Roles("ORGANIZER", "ADMIN")
  @ApiTags("finance-bank-accounts")
  @ApiOperation({
    summary: "Danh sách tài khoản nhận tiền (mặc định + ghi đè theo sự kiện), số tài khoản đã che",
  })
  @ApiQuery({
    name: "organizer_id",
    required: false,
    description: "Bắt buộc khi gọi bằng role ADMIN",
  })
  @ApiOkResponse({ type: OrganizerBankAccountListResponse })
  listOrganizerAccounts(
    @CurrentUser() user: AuthUser,
    @Query("organizer_id") organizerId?: string,
  ) {
    return this.bankAccounts.listOrganizerAccounts(user, organizerId);
  }

  @Put("organizer/payout-accounts/default")
  @Roles("ORGANIZER")
  @ApiTags("finance-bank-accounts")
  @ApiOperation({
    summary: "Cấu hình tài khoản ngân hàng nhận tiền mặc định của Ban tổ chức (mã hóa AES-256-GCM)",
  })
  @ApiOkResponse({ type: OrganizerBankAccountResponse })
  upsertOrganizerDefaultAccount(
    @CurrentUser() user: AuthUser,
    @Body() body: UpsertOrganizerBankAccountDto,
    @Headers("x-request-id") traceId?: string,
  ) {
    return this.bankAccounts.upsertOrganizerDefaultAccount(user, body, traceId);
  }

  @Get("organizer/events/:eventId/payout-account")
  @Roles("ORGANIZER", "ADMIN")
  @ApiTags("finance-bank-accounts")
  @ApiOperation({
    summary:
      "Xem tài khoản ngân hàng hiệu lực cho sự kiện (ưu tiên ghi đè sự kiện, sau đó mặc định)",
  })
  @ApiOkResponse({ type: EventBankAccountResolutionResponse })
  @ApiResponse({ status: 404, description: "EVENT_NOT_FOUND" })
  getEventPayoutAccount(
    @Param("eventId", ParseUUIDPipe) eventId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.bankAccounts.getEventPayoutAccount(eventId, user);
  }

  @Put("organizer/events/:eventId/payout-account")
  @Roles("ORGANIZER")
  @ApiTags("finance-bank-accounts")
  @ApiOperation({
    summary: "Cấu hình tài khoản ngân hàng ghi đè riêng cho một sự kiện (mã hóa AES-256-GCM)",
  })
  @ApiOkResponse({ type: OrganizerBankAccountResponse })
  @ApiResponse({ status: 404, description: "EVENT_NOT_FOUND" })
  upsertEventPayoutAccount(
    @Param("eventId", ParseUUIDPipe) eventId: string,
    @CurrentUser() user: AuthUser,
    @Body() body: UpsertOrganizerBankAccountDto,
    @Headers("x-request-id") traceId?: string,
  ) {
    return this.bankAccounts.upsertEventPayoutAccount(eventId, user, body, traceId);
  }

  @Delete("organizer/events/:eventId/payout-account")
  @Roles("ORGANIZER")
  @ApiTags("finance-bank-accounts")
  @ApiOperation({
    summary: "Xóa tài khoản ghi đè của sự kiện để quay về dùng tài khoản mặc định của Ban tổ chức",
  })
  @ApiOkResponse({ type: DeleteEventBankAccountResponse })
  @ApiResponse({ status: 404, description: "EVENT_NOT_FOUND" })
  deleteEventPayoutAccount(
    @Param("eventId", ParseUUIDPipe) eventId: string,
    @CurrentUser() user: AuthUser,
    @Headers("x-request-id") traceId?: string,
  ) {
    return this.bankAccounts.deleteEventPayoutAccount(eventId, user, traceId);
  }

  // ===================== Organizer Payouts & Clawbacks =====================

  @Get("organizer/events/:eventId/payout-summary")
  @Roles("ORGANIZER", "ADMIN")
  @ApiTags("finance-payouts")
  @ApiOperation({
    summary:
      "Tổng hợp doanh thu chưa giải ngân, phí nền tảng dự kiến và điều kiện lập payout của sự kiện",
  })
  @ApiOkResponse({ type: EventPayoutSummaryResponse })
  @ApiResponse({ status: 404, description: "EVENT_NOT_FOUND" })
  getEventPayoutSummary(
    @Param("eventId", ParseUUIDPipe) eventId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.payouts.getEventPayoutSummary(eventId, user);
  }

  @Post("organizer/events/:eventId/payouts")
  @Roles("ORGANIZER")
  @ApiTags("finance-payouts")
  @ApiHeader({ name: "Idempotency-Key", required: true })
  @ApiOperation({
    summary: "Ban tổ chức gửi yêu cầu đối soát & lập lệnh payout cho sự kiện đã đủ điều kiện",
  })
  @ApiCreatedResponse({ type: PayoutResponse })
  @ApiResponse({ status: 404, description: "EVENT_NOT_FOUND" })
  @ApiResponse({
    status: 409,
    description:
      "EVENT_CANCELLED | EVENT_NOT_ENDED | PAYOUT_HOLD_ACTIVE | BANK_ACCOUNT_REQUIRED | NO_UNSETTLED_REVENUE | ACTIVE_PAYOUT_EXISTS",
  })
  @ApiResponse({ status: 422, description: "IDEMPOTENCY_KEY_REUSED" })
  createOrganizerPayout(
    @Param("eventId", ParseUUIDPipe) eventId: string,
    @CurrentUser() user: AuthUser,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Body() body: CreateOrganizerPayoutDto,
    @Headers("x-request-id") traceId?: string,
  ) {
    return this.payouts.createPayout(
      eventId,
      user,
      idempotencyKey,
      { asAdmin: false, note: body.note },
      traceId,
    );
  }

  @Get("organizer/payouts")
  @Roles("ORGANIZER")
  @ApiTags("finance-payouts")
  @ApiOperation({ summary: "Danh sách đợt payout của Ban tổ chức (mới nhất trước)" })
  @ApiQuery({ name: "event_id", required: false })
  @ApiQuery({ name: "status", required: false })
  @ApiQuery({ name: "cursor", required: false })
  @ApiQuery({ name: "limit", required: false })
  @ApiOkResponse({ type: PayoutPageResponse })
  listOrganizerPayouts(
    @CurrentUser() user: AuthUser,
    @Query("event_id") eventId?: string,
    @Query("status") status?: string,
    @Query("cursor") cursor?: string,
    @Query("limit") limit?: string,
  ) {
    return this.payouts.listPayouts(user, {
      eventId,
      status,
      cursor,
      limit: parseLimit(limit),
    });
  }

  @Get("organizer/payouts/:id")
  @Roles("ORGANIZER")
  @ApiTags("finance-payouts")
  @ApiOperation({
    summary: "Chi tiết đợt payout của Ban tổ chức (kèm các dòng doanh thu & cấn trừ)",
  })
  @ApiOkResponse({ type: PayoutDetailResponse })
  @ApiResponse({ status: 404, description: "PAYOUT_NOT_FOUND" })
  getOrganizerPayout(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.payouts.getPayoutDetail(id, user);
  }

  @Get("organizer/clawbacks")
  @Roles("ORGANIZER")
  @ApiTags("finance-payouts")
  @ApiOperation({ summary: "Danh sách công nợ thu hồi của Ban tổ chức (do hoàn tiền sau payout)" })
  @ApiQuery({ name: "status", required: false })
  @ApiQuery({ name: "cursor", required: false })
  @ApiQuery({ name: "limit", required: false })
  @ApiOkResponse({ type: ClawbackPageResponse })
  listOrganizerClawbacks(
    @CurrentUser() user: AuthUser,
    @Query("status") status?: string,
    @Query("cursor") cursor?: string,
    @Query("limit") limit?: string,
  ) {
    return this.treasury.listClawbacks(user, {
      status,
      cursor,
      limit: parseLimit(limit),
    });
  }

  // ===================== Admin Treasury & Platform Account =====================

  @Get("admin/finance/platform-account")
  @Roles("ADMIN")
  @ApiTags("finance-admin-treasury")
  @ApiOperation({
    summary: "Xem tài khoản ngân hàng nhận tiền quyết toán của Sàn (số tài khoản đã che)",
  })
  @ApiOkResponse({ type: PlatformAccountEnvelopeResponse })
  async getPlatformAccount() {
    return { account: await this.bankAccounts.getPlatformAccount() };
  }

  @Put("admin/finance/platform-account")
  @Roles("ADMIN")
  @ApiTags("finance-admin-treasury")
  @ApiOperation({
    summary: "Admin cấu hình tài khoản ngân hàng nhận quyết toán của Sàn (mã hóa AES-256-GCM)",
  })
  @ApiOkResponse({ type: PlatformBankAccountResponse })
  upsertPlatformAccount(
    @CurrentUser() user: AuthUser,
    @Body() body: UpsertPlatformBankAccountDto,
    @Headers("x-request-id") traceId?: string,
  ) {
    return this.bankAccounts.upsertPlatformAccount(user, body, traceId);
  }

  @Get("admin/finance/overview")
  @Roles("ADMIN")
  @ApiTags("finance-admin-treasury")
  @ApiOperation({
    summary:
      "Tổng quan dòng tiền & số dư sổ cái toàn sàn (PROVIDER_RECEIVABLE, PLATFORM_CASH, VAT, phí sàn, phải trả Organizer, clawback)",
  })
  @ApiOkResponse({ type: AdminFinanceOverviewResponse })
  getAdminOverview() {
    return this.treasury.getAdminOverview();
  }

  @Get("admin/finance/ledger/trial-balance")
  @Roles("ADMIN")
  @ApiTags("finance-admin-treasury")
  @ApiOperation({
    summary:
      "Bảng cân đối thử của sổ cái: tổng Nợ/Có theo tài khoản (và cổng), cờ balanced (tổng Nợ = tổng Có)",
  })
  @ApiOkResponse({ type: LedgerTrialBalanceResponse })
  getTrialBalance() {
    return this.treasury.getTrialBalance();
  }

  @Get("admin/finance/ledger/entries")
  @Roles("ADMIN")
  @ApiTags("finance-admin-treasury")
  @ApiOperation({
    summary: "Dòng sổ cái theo ref_id (đơn, payout, đợt đối soát…) hoặc toàn sổ, mới nhất trước",
  })
  @ApiQuery({ name: "ref_id", required: false })
  @ApiQuery({ name: "kind", required: false })
  @ApiQuery({ name: "cursor", required: false })
  @ApiQuery({ name: "limit", required: false })
  @ApiOkResponse({ type: LedgerEntryPageResponse })
  listLedgerEntries(
    @Query("ref_id") refId?: string,
    @Query("kind") kind?: string,
    @Query("cursor") cursor?: string,
    @Query("limit") limit?: string,
  ) {
    return this.treasury.listLedgerEntries({ refId, kind, cursor, limit: parseLimit(limit) });
  }

  @Get("admin/finance/events")
  @Roles("ADMIN")
  @ApiTags("finance-admin-treasury")
  @ApiOperation({
    summary: "Bảng đối soát doanh thu, tài khoản ngân hàng và trạng thái payout theo từng sự kiện",
  })
  @ApiQuery({ name: "organizer_id", required: false })
  @ApiQuery({ name: "status", required: false })
  @ApiQuery({ name: "cursor", required: false })
  @ApiQuery({ name: "limit", required: false })
  @ApiOkResponse({ type: AdminFinanceEventsPageResponse })
  listAdminEvents(
    @Query("organizer_id") organizerId?: string,
    @Query("status") status?: string,
    @Query("cursor") cursor?: string,
    @Query("limit") limit?: string,
  ) {
    return this.treasury.listAdminEvents({
      organizerId,
      status,
      cursor,
      limit: parseLimit(limit),
    });
  }

  @Get("admin/finance/discrepancies")
  @Roles("ADMIN")
  @ApiTags("finance-admin-treasury")
  @ApiOperation({
    summary:
      "Chênh lệch cần xử lý (vd. hoàn tiền không khớp số tiền đơn); hệ thống không tự đảo bút toán",
  })
  @ApiQuery({ name: "kind", required: false, enum: ["REFUND_AMOUNT_MISMATCH"] })
  @ApiQuery({ name: "cursor", required: false })
  @ApiQuery({ name: "limit", required: false })
  @ApiOkResponse({ type: FinanceDiscrepancyPageResponse })
  listDiscrepancies(
    @Query("kind") kind?: string,
    @Query("cursor") cursor?: string,
    @Query("limit") limit?: string,
  ) {
    return this.treasury.listDiscrepancies(cursor, parseLimit(limit), kind);
  }

  @Get("admin/finance/settlements")
  @Roles("ADMIN")
  @ApiTags("finance-admin-treasury")
  @ApiOperation({ summary: "Lịch sử các đợt đối soát tiền từ cổng thanh toán về ngân hàng Sàn" })
  @ApiQuery({ name: "cursor", required: false })
  @ApiQuery({ name: "limit", required: false })
  @ApiOkResponse({ type: ProviderSettlementPageResponse })
  listSettlements(@Query("cursor") cursor?: string, @Query("limit") limit?: string) {
    return this.treasury.listProviderSettlements(cursor, parseLimit(limit));
  }

  @Post("admin/finance/settlements")
  @Roles("ADMIN")
  @ApiTags("finance-admin-treasury")
  @ApiHeader({ name: "Idempotency-Key", required: true })
  @ApiOperation({
    summary:
      "Ghi nhận tiền từ cổng thanh toán đã về tài khoản ngân hàng Sàn (Nợ PLATFORM_CASH amount + PAYMENT_GATEWAY_FEE_EXPENSE fee / Có PROVIDER_RECEIVABLE của đúng cổng amount + fee)",
  })
  @ApiCreatedResponse({ type: ProviderSettlementResponse })
  @ApiResponse({
    status: 409,
    description:
      "PLATFORM_ACCOUNT_NOT_CONFIGURED | EXCEEDS_PROVIDER_RECEIVABLE | DUPLICATE_BANK_REFERENCE",
  })
  @ApiResponse({ status: 422, description: "IDEMPOTENCY_KEY_REUSED" })
  recordSettlement(
    @CurrentUser() user: AuthUser,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Body() body: RecordProviderSettlementDto,
    @Headers("x-request-id") traceId?: string,
  ) {
    return this.treasury.recordProviderSettlement(user, idempotencyKey, body, traceId);
  }

  @Get("admin/finance/clawbacks")
  @Roles("ADMIN")
  @ApiTags("finance-admin-treasury")
  @ApiOperation({ summary: "Danh sách công nợ thu hồi từ Ban tổ chức toàn sàn" })
  @ApiQuery({ name: "organizer_id", required: false })
  @ApiQuery({ name: "status", required: false })
  @ApiQuery({ name: "cursor", required: false })
  @ApiQuery({ name: "limit", required: false })
  @ApiOkResponse({ type: ClawbackPageResponse })
  listAdminClawbacks(
    @CurrentUser() user: AuthUser,
    @Query("organizer_id") organizerId?: string,
    @Query("status") status?: string,
    @Query("cursor") cursor?: string,
    @Query("limit") limit?: string,
  ) {
    return this.treasury.listClawbacks(user, {
      organizerId,
      status,
      cursor,
      limit: parseLimit(limit),
    });
  }

  @Post("admin/finance/clawbacks/:id/settle")
  @Roles("ADMIN")
  @ApiTags("finance-admin-treasury")
  @ApiHeader({ name: "Idempotency-Key", required: true })
  @ApiOperation({
    summary:
      "Ghi nhận Ban tổ chức chuyển trả trực tiếp khoản công nợ thu hồi (Nợ PLATFORM_CASH / Có ORGANIZER_CLAWBACK)",
  })
  @ApiCreatedResponse({ type: ClawbackResponse })
  @ApiResponse({ status: 404, description: "CLAWBACK_NOT_FOUND" })
  @ApiResponse({
    status: 409,
    description: "CLAWBACK_AMOUNT_EXCEEDS_AVAILABLE | DUPLICATE_BANK_REFERENCE",
  })
  settleClawbackManual(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Body() body: SettleClawbackDto,
    @Headers("x-request-id") traceId?: string,
  ) {
    return this.treasury.settleClawbackManual(user, idempotencyKey, id, body, traceId);
  }

  // ===================== Admin Payout Workflow =====================

  @Get("admin/payouts")
  @Roles("ADMIN")
  @ApiTags("finance-admin-payouts")
  @ApiOperation({
    summary: "Danh sách mọi đợt payout toàn sàn (lọc theo trạng thái/tổ chức/sự kiện)",
  })
  @ApiQuery({ name: "organizer_id", required: false })
  @ApiQuery({ name: "event_id", required: false })
  @ApiQuery({ name: "status", required: false })
  @ApiQuery({ name: "cursor", required: false })
  @ApiQuery({ name: "limit", required: false })
  @ApiOkResponse({ type: PayoutPageResponse })
  listAdminPayouts(
    @CurrentUser() user: AuthUser,
    @Query("organizer_id") organizerId?: string,
    @Query("event_id") eventId?: string,
    @Query("status") status?: string,
    @Query("cursor") cursor?: string,
    @Query("limit") limit?: string,
  ) {
    return this.payouts.listPayouts(user, {
      organizerId,
      eventId,
      status,
      cursor,
      limit: parseLimit(limit),
    });
  }

  @Get("admin/payouts/:id")
  @Roles("ADMIN")
  @ApiTags("finance-admin-payouts")
  @ApiOperation({ summary: "Chi tiết đợt payout cho Admin (số tài khoản ở bản này được che)" })
  @ApiOkResponse({ type: PayoutDetailResponse })
  @ApiResponse({ status: 404, description: "PAYOUT_NOT_FOUND" })
  getAdminPayout(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.payouts.getPayoutDetail(id, user);
  }

  @Get("admin/payouts/:id/bank-details")
  @Roles("ADMIN")
  @ApiTags("finance-admin-payouts")
  @ApiOperation({
    summary:
      "Giải mã số tài khoản thụ hưởng đầy đủ để Admin thực hiện chuyển khoản (luôn ghi AuditRecorded)",
  })
  @ApiOkResponse({ type: PayoutBankDetailsResponse })
  @ApiResponse({ status: 404, description: "PAYOUT_NOT_FOUND" })
  getAdminPayoutBankDetails(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Headers("x-request-id") traceId?: string,
  ) {
    return this.payouts.getPayoutBankDetails(id, user, traceId);
  }

  @Post("admin/payouts")
  @Roles("ADMIN")
  @ApiTags("finance-admin-payouts")
  @ApiHeader({ name: "Idempotency-Key", required: true })
  @ApiOperation({ summary: "Admin chủ động lập đợt payout cho một sự kiện" })
  @ApiCreatedResponse({ type: PayoutResponse })
  @ApiResponse({ status: 404, description: "EVENT_NOT_FOUND" })
  @ApiResponse({
    status: 409,
    description:
      "EVENT_CANCELLED | ACTIVE_PAYOUT_EXISTS | BANK_ACCOUNT_REQUIRED | NO_UNSETTLED_REVENUE",
  })
  createAdminPayout(
    @CurrentUser() user: AuthUser,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Body() body: CreateAdminPayoutDto,
    @Headers("x-request-id") traceId?: string,
  ) {
    return this.payouts.createPayout(
      body.event_id,
      user,
      idempotencyKey,
      {
        asAdmin: true,
        force_before_hold_end: body.force_before_hold_end,
        note: body.note,
      },
      traceId,
    );
  }

  @Post("admin/payouts/:id/approve")
  @Roles("ADMIN")
  @ApiTags("finance-admin-payouts")
  @ApiHeader({ name: "Idempotency-Key", required: true })
  @ApiOperation({
    summary: "Duyệt payout (PENDING_APPROVAL -> APPROVED) và ghi bút toán PAYOUT_ACCRUAL",
  })
  @ApiCreatedResponse({ type: PayoutResponse })
  @ApiResponse({ status: 404, description: "PAYOUT_NOT_FOUND" })
  @ApiResponse({
    status: 409,
    description: "INVALID_PAYOUT_STATE | EVENT_CANCELLED | PAYOUT_CONTAINS_REFUNDED_ORDERS",
  })
  approvePayout(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Body() body: OptionalNoteDto,
    @Headers("x-request-id") traceId?: string,
  ) {
    return this.payouts.approvePayout(id, user, idempotencyKey, body.note, traceId);
  }

  @Post("admin/payouts/:id/reject")
  @Roles("ADMIN")
  @ApiTags("finance-admin-payouts")
  @ApiHeader({ name: "Idempotency-Key", required: true })
  @ApiOperation({ summary: "Từ chối payout ở trạng thái PENDING_APPROVAL và nhả lại doanh thu" })
  @ApiCreatedResponse({ type: PayoutResponse })
  @ApiResponse({ status: 404, description: "PAYOUT_NOT_FOUND" })
  @ApiResponse({ status: 409, description: "INVALID_PAYOUT_STATE" })
  rejectPayout(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Body() body: PayoutReasonDto,
    @Headers("x-request-id") traceId?: string,
  ) {
    return this.payouts.rejectPayout(id, user, idempotencyKey, body.reason, traceId);
  }

  @Post("admin/payouts/:id/hold")
  @Roles("ADMIN")
  @ApiTags("finance-admin-payouts")
  @ApiHeader({ name: "Idempotency-Key", required: true })
  @ApiOperation({ summary: "Tạm giữ payout (PENDING_APPROVAL/APPROVED -> ON_HOLD)" })
  @ApiCreatedResponse({ type: PayoutResponse })
  @ApiResponse({ status: 404, description: "PAYOUT_NOT_FOUND" })
  @ApiResponse({ status: 409, description: "INVALID_PAYOUT_STATE" })
  holdPayout(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Body() body: PayoutReasonDto,
    @Headers("x-request-id") traceId?: string,
  ) {
    return this.payouts.holdPayout(id, user, idempotencyKey, body.reason, traceId);
  }

  @Post("admin/payouts/:id/release-hold")
  @Roles("ADMIN")
  @ApiTags("finance-admin-payouts")
  @ApiHeader({ name: "Idempotency-Key", required: true })
  @ApiOperation({ summary: "Gỡ tạm giữ payout (ON_HOLD -> trạng thái trước khi giữ)" })
  @ApiCreatedResponse({ type: PayoutResponse })
  @ApiResponse({ status: 404, description: "PAYOUT_NOT_FOUND" })
  @ApiResponse({
    status: 409,
    description: "INVALID_PAYOUT_STATE | EVENT_CANCELLED | PAYOUT_CONTAINS_REFUNDED_ORDERS",
  })
  releaseHoldPayout(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Body() body: OptionalNoteDto,
    @Headers("x-request-id") traceId?: string,
  ) {
    return this.payouts.releaseHoldPayout(id, user, idempotencyKey, body.note, traceId);
  }

  @Post("admin/payouts/:id/cancel")
  @Roles("ADMIN")
  @ApiTags("finance-admin-payouts")
  @ApiHeader({ name: "Idempotency-Key", required: true })
  @ApiOperation({
    summary:
      "Hủy payout chưa chi trả (ghi bút toán đảo PAYOUT_REVERSAL nếu đã duyệt và nhả lại doanh thu)",
  })
  @ApiCreatedResponse({ type: PayoutResponse })
  @ApiResponse({ status: 404, description: "PAYOUT_NOT_FOUND" })
  @ApiResponse({ status: 409, description: "INVALID_PAYOUT_STATE" })
  cancelPayout(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Body() body: PayoutReasonDto,
    @Headers("x-request-id") traceId?: string,
  ) {
    return this.payouts.cancelPayout(id, user, idempotencyKey, body.reason, traceId);
  }

  @Post("admin/payouts/:id/pay")
  @Roles("ADMIN")
  @ApiTags("finance-admin-payouts")
  @ApiHeader({ name: "Idempotency-Key", required: true })
  @ApiOperation({
    summary:
      "Xác nhận đã chuyển khoản payout (APPROVED -> PAID), kiểm tra số dư PLATFORM_CASH và ghi bút toán PAYOUT_DISBURSED",
  })
  @ApiCreatedResponse({ type: PayoutResponse })
  @ApiResponse({ status: 403, description: "DEMO_PAYOUT_FORBIDDEN (ở production)" })
  @ApiResponse({ status: 404, description: "PAYOUT_NOT_FOUND" })
  @ApiResponse({
    status: 409,
    description: "INVALID_PAYOUT_STATE | INSUFFICIENT_PLATFORM_CASH | DUPLICATE_BANK_REFERENCE",
  })
  payPayout(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Body() body: PayPayoutDto,
    @Headers("x-request-id") traceId?: string,
  ) {
    return this.payouts.payPayout(id, user, idempotencyKey, body, traceId);
  }
}
