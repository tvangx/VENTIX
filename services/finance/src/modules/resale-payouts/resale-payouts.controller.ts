import {
  Body,
  Controller,
  Get,
  Header,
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
import { ResalePayoutsService } from "./resale-payouts.service";

function parseLimit(limit = "50"): number {
  if (!/^\d+$/.test(limit) || Number(limit) < 1 || Number(limit) > 200)
    throw new ProblemException("INVALID_LIMIT", 400, "Limit phải từ 1 đến 200");
  return Number(limit);
}
function parseResolution(resolution: string | undefined): string | undefined {
  if (
    resolution !== undefined &&
    !["UNRESOLVED", "RETURN_APPROVED", "RETURNED", "FORFEITED"].includes(resolution)
  )
    throw new ProblemException("INVALID_RESOLUTION", 400, "resolution không hợp lệ");
  return resolution;
}

function parseStatus(status: string | undefined): string | undefined {
  if (
    status !== undefined &&
    !["PENDING_APPROVAL", "APPROVED", "ON_HOLD", "PAID", "REJECTED"].includes(status)
  )
    throw new ProblemException("INVALID_STATUS", 400, "status không hợp lệ");
  return status;
}

@ApiBearerAuth()
@ApiResponse({ status: 401, description: "JWT thiếu hoặc không hợp lệ (problem+json)" })
@ApiResponse({ status: 403, description: "Sai role (problem+json)" })
@Controller()
export class ResalePayoutsController {
  constructor(private readonly payouts: ResalePayoutsService) {}

  // ===================== Người bán =====================

  @Put("me/payout-account")
  @Header("Cache-Control", "private, no-store")
  @ApiTags("resale-seller-payouts")
  @ApiOperation({
    summary: "Đăng ký/cập nhật tài khoản nhận tiền khi bán vé (số tài khoản được mã hóa)",
  })
  @ApiOkResponse({ type: SellerAccountResponse })
  upsertAccount(
    @CurrentUser() user: AuthUser,
    @Body() body: UpsertSellerAccountDto,
    @Headers("x-request-id") traceId?: string,
  ) {
    return this.payouts.upsertAccount(user, body, traceId);
  }

  @Get("me/payout-account")
  @Header("Cache-Control", "private, no-store")
  @ApiTags("resale-seller-payouts")
  @ApiOperation({ summary: "Xem tài khoản nhận tiền của tôi (số tài khoản được che)" })
  @ApiOkResponse({ type: SellerAccountResponse })
  @ApiResponse({ status: 404, description: "SELLER_ACCOUNT_NOT_FOUND" })
  getAccount(@CurrentUser() user: AuthUser) {
    return this.payouts.getAccount(user);
  }

  @Get("me/resale-payouts")
  @Header("Cache-Control", "private, no-store")
  @ApiTags("resale-seller-payouts")
  @ApiOperation({ summary: "Các khoản tiền bán vé của tôi và trạng thái chi trả" })
  @ApiQuery({ name: "cursor", required: false })
  @ApiQuery({ name: "limit", required: false })
  @ApiOkResponse({ type: ResalePayoutPageResponse })
  listMine(
    @CurrentUser() user: AuthUser,
    @Query("cursor") cursor?: string,
    @Query("limit") limit?: string,
  ) {
    return this.payouts.listMine(user, cursor, parseLimit(limit));
  }

  // ===================== Admin =====================

  @Get("admin/resale-payouts")
  @Roles("ADMIN")
  @Header("Cache-Control", "private, no-store")
  @ApiTags("finance-admin-resale-payouts")
  @ApiOperation({ summary: "Danh sách payout người bán resale (lọc theo trạng thái)" })
  @ApiQuery({
    name: "status",
    required: false,
    enum: ["PENDING_APPROVAL", "APPROVED", "ON_HOLD", "PAID", "REJECTED"],
  })
  @ApiQuery({
    name: "resolution",
    required: false,
    enum: ["UNRESOLVED", "RETURN_APPROVED", "RETURNED", "FORFEITED"],
    description: "Lọc payout REJECTED theo bước xử lý quỹ chờ xử lý (UNRESOLVED = chưa xử lý)",
  })
  @ApiQuery({ name: "cursor", required: false })
  @ApiQuery({ name: "limit", required: false })
  @ApiOkResponse({ type: ResalePayoutPageResponse })
  list(
    @CurrentUser() user: AuthUser,
    @Query("status") status?: string,
    @Query("resolution") resolution?: string,
    @Query("cursor") cursor?: string,
    @Query("limit") limit?: string,
  ) {
    return this.payouts.list(user, {
      status: parseStatus(status),
      resolution: parseResolution(resolution),
      cursor,
      limit: parseLimit(limit),
    });
  }

  @Get("admin/resale-payouts/:id")
  @Roles("ADMIN")
  @Header("Cache-Control", "private, no-store")
  @ApiTags("finance-admin-resale-payouts")
  @ApiOperation({ summary: "Chi tiết payout (số tài khoản chỉ hiện 4 số cuối)" })
  @ApiOkResponse({ type: ResalePayoutResponse })
  @ApiResponse({ status: 404, description: "PAYOUT_NOT_FOUND" })
  get(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.payouts.get(user, id);
  }

  @Get("admin/resale-payouts/:id/bank-details")
  @Roles("ADMIN")
  @Header("Cache-Control", "private, no-store")
  @ApiTags("finance-admin-resale-payouts")
  @ApiOperation({ summary: "Giải mã số tài khoản người bán để chuyển khoản (luôn ghi audit)" })
  @ApiOkResponse({ type: ResalePayoutBankDetailsResponse })
  @ApiResponse({ status: 404, description: "PAYOUT_NOT_FOUND" })
  @ApiResponse({ status: 409, description: "INVALID_PAYOUT_STATE (chưa duyệt)" })
  bankDetails(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Headers("x-request-id") traceId?: string,
  ) {
    return this.payouts.bankDetails(id, user, traceId);
  }

  @Post("admin/resale-payouts/:id/approve")
  @Roles("ADMIN")
  @ApiTags("finance-admin-resale-payouts")
  @ApiHeader({ name: "Idempotency-Key", required: true })
  @ApiOperation({
    summary: "Duyệt payout (PENDING_APPROVAL → APPROVED), chụp tài khoản nhận tiền của người bán",
  })
  @ApiCreatedResponse({ type: ResalePayoutResponse })
  @ApiResponse({ status: 404, description: "PAYOUT_NOT_FOUND" })
  @ApiResponse({ status: 409, description: "INVALID_PAYOUT_STATE | SELLER_ACCOUNT_REQUIRED" })
  approve(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("x-request-id") traceId?: string,
  ) {
    return this.payouts.approve(id, user, key, traceId);
  }

  @Post("admin/resale-payouts/:id/hold")
  @Roles("ADMIN")
  @ApiTags("finance-admin-resale-payouts")
  @ApiHeader({ name: "Idempotency-Key", required: true })
  @ApiOperation({ summary: "Tạm giữ payout (PENDING_APPROVAL/APPROVED → ON_HOLD) kèm lý do" })
  @ApiCreatedResponse({ type: ResalePayoutResponse })
  @ApiResponse({ status: 404, description: "PAYOUT_NOT_FOUND" })
  @ApiResponse({ status: 409, description: "INVALID_PAYOUT_STATE" })
  hold(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Headers("idempotency-key") key: string | undefined,
    @Body() body: HoldResalePayoutDto,
    @Headers("x-request-id") traceId?: string,
  ) {
    return this.payouts.hold(id, user, key, body, traceId);
  }

  @Post("admin/resale-payouts/:id/resume")
  @Roles("ADMIN")
  @ApiTags("finance-admin-resale-payouts")
  @ApiHeader({ name: "Idempotency-Key", required: true })
  @ApiOperation({ summary: "Tiếp tục payout đang tạm giữ (ON_HOLD → trạng thái trước đó)" })
  @ApiCreatedResponse({ type: ResalePayoutResponse })
  @ApiResponse({ status: 404, description: "PAYOUT_NOT_FOUND" })
  @ApiResponse({ status: 409, description: "INVALID_PAYOUT_STATE" })
  resume(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("x-request-id") traceId?: string,
  ) {
    return this.payouts.resume(id, user, key, traceId);
  }

  @Post("admin/resale-payouts/:id/reject")
  @Roles("ADMIN")
  @ApiTags("finance-admin-resale-payouts")
  @ApiHeader({ name: "Idempotency-Key", required: true })
  @ApiOperation({
    summary:
      "Từ chối vĩnh viễn payout (PENDING_APPROVAL/APPROVED/ON_HOLD → REJECTED): chuyển sang quỹ chờ xử lý, xóa snapshot tài khoản",
  })
  @ApiCreatedResponse({ type: ResalePayoutResponse })
  @ApiResponse({ status: 404, description: "PAYOUT_NOT_FOUND" })
  @ApiResponse({ status: 409, description: "INVALID_PAYOUT_STATE | PAYOUT_CONFLICT" })
  reject(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Headers("idempotency-key") key: string | undefined,
    @Body() body: RejectResalePayoutDto,
    @Headers("x-request-id") traceId?: string,
  ) {
    return this.payouts.reject(id, user, key, body, traceId);
  }

  @Post("admin/resale-payouts/:id/unclaimed/forfeit")
  @Roles("ADMIN")
  @ApiTags("finance-admin-resale-payouts")
  @ApiHeader({ name: "Idempotency-Key", required: true })
  @ApiOperation({
    summary:
      "Sung công tiền của payout REJECTED chưa xử lý (UNCLAIMED_SELLER_FUNDS → PLATFORM_OTHER_INCOME), bắt buộc lý do",
  })
  @ApiCreatedResponse({ type: ResalePayoutResponse })
  @ApiResponse({ status: 404, description: "PAYOUT_NOT_FOUND" })
  @ApiResponse({ status: 409, description: "INVALID_PAYOUT_STATE | PAYOUT_CONFLICT" })
  forfeit(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Headers("idempotency-key") key: string | undefined,
    @Body() body: ForfeitResalePayoutDto,
    @Headers("x-request-id") traceId?: string,
  ) {
    return this.payouts.forfeit(id, user, key, body, traceId);
  }

  @Post("admin/resale-payouts/:id/unclaimed/return")
  @Roles("ADMIN")
  @ApiTags("finance-admin-resale-payouts")
  @ApiHeader({ name: "Idempotency-Key", required: true })
  @ApiOperation({
    summary:
      "Duyệt trả lại tiền cho người bán (payout REJECTED chưa xử lý → RETURN_APPROVED), chụp tài khoản HIỆN TẠI của người bán",
  })
  @ApiCreatedResponse({ type: ResalePayoutResponse })
  @ApiResponse({ status: 404, description: "PAYOUT_NOT_FOUND" })
  @ApiResponse({
    status: 409,
    description: "INVALID_PAYOUT_STATE | SELLER_ACCOUNT_REQUIRED | PAYOUT_CONFLICT",
  })
  approveReturn(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("x-request-id") traceId?: string,
  ) {
    return this.payouts.approveReturn(id, user, key, traceId);
  }

  @Post("admin/resale-payouts/:id/unclaimed/return/pay")
  @Roles("ADMIN")
  @ApiTags("finance-admin-resale-payouts")
  @ApiHeader({ name: "Idempotency-Key", required: true })
  @ApiOperation({
    summary:
      "Ghi nhận đã chuyển khoản trả lại người bán (RETURN_APPROVED → RETURNED) kèm mã giao dịch ngân hàng; báo người bán",
  })
  @ApiCreatedResponse({ type: ResalePayoutResponse })
  @ApiResponse({ status: 404, description: "PAYOUT_NOT_FOUND" })
  @ApiResponse({
    status: 409,
    description: "INVALID_PAYOUT_STATE | DUPLICATE_BANK_REFERENCE | INSUFFICIENT_PLATFORM_CASH",
  })
  payReturn(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Headers("idempotency-key") key: string | undefined,
    @Body() body: PayResalePayoutDto,
    @Headers("x-request-id") traceId?: string,
  ) {
    return this.payouts.payReturn(id, user, key, body, traceId);
  }

  @Post("admin/resale-payouts/:id/pay")
  @Roles("ADMIN")
  @ApiTags("finance-admin-resale-payouts")
  @ApiHeader({ name: "Idempotency-Key", required: true })
  @ApiOperation({
    summary: "Ghi nhận đã chuyển khoản thủ công (APPROVED → PAID) kèm mã giao dịch ngân hàng",
  })
  @ApiCreatedResponse({ type: ResalePayoutResponse })
  @ApiResponse({ status: 404, description: "PAYOUT_NOT_FOUND" })
  @ApiResponse({
    status: 409,
    description: "INVALID_PAYOUT_STATE | DUPLICATE_BANK_REFERENCE | INSUFFICIENT_PLATFORM_CASH",
  })
  pay(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Headers("idempotency-key") key: string | undefined,
    @Body() body: PayResalePayoutDto,
    @Headers("x-request-id") traceId?: string,
  ) {
    return this.payouts.pay(id, user, key, body, traceId);
  }
}
