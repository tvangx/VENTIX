import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from "@nestjs/common";
import { ApiBearerAuth, ApiExcludeController, ApiOperation, ApiTags } from "@nestjs/swagger";
import { IsIn, IsInt, IsOptional, IsUUID, Max, Min } from "class-validator";
import { Type } from "class-transformer";
import { AuthUser, CurrentUser, Public, Roles } from "@ticketing/auth-guard";
import { ProblemException } from "@ticketing/common";
import { ENV } from "../../app.tokens";
import { Env } from "../../config/env.schema";
import { PaymentRepository } from "../payments/payment.repository";
import { MockGatewayCore, REFUND_OUTCOMES, RefundOutcomeSetting } from "./mock-gateway.core";
import { MockGatewayService } from "./mock-gateway.service";
import { SCENARIO_NAMES, SCENARIOS, ScenarioName } from "./scenarios";

class DecideDto {
  @IsIn([...SCENARIO_NAMES]) scenario!: ScenarioName;
}
class SettingsDto {
  @IsOptional() @IsIn([...REFUND_OUTCOMES]) refund_outcome?: RefundOutcomeSetting;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(3600) ipn_delay_sec?: number;
}
class AgeDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1440) minutes?: number;
}
class PaymentsQuery {
  @IsOptional() @IsUUID() order_id?: string;
  @IsOptional() @IsUUID() resale_order_id?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limit?: number;
}
class ReportQuery {
  @IsOptional() from?: string;
  @IsOptional() to?: string;
}

/** Thông tin chế độ cổng để màn hình quyết định có hiện công cụ demo hay không. Không chứa bí mật. */
@ApiExcludeController()
@Controller("gateway-info")
export class GatewayInfoController {
  constructor(@Inject(ENV) private readonly env: Env) {}
  @Public()
  @Get()
  info(): { mode: "mock" | "vnpay" | "none"; mock_flow: string | null; demo_tools: boolean } {
    const mode = this.env.VNPAY_ENABLED ? "vnpay" : this.env.MOCK_PAYMENT_ENABLED ? "mock" : "none";
    return {
      mode,
      mock_flow: mode === "mock" ? this.env.MOCK_GATEWAY_FLOW : null,
      demo_tools: this.env.DEMO_TOOLS_ENABLED,
    };
  }
}

/**
 * Công cụ demo luồng tiền (ADR-0035). Chỉ ADMIN toàn nền tảng, và chỉ khi DEMO_TOOLS_ENABLED (env bị cấm khi
 * NODE_ENV=production hoặc mode=vnpay). Mọi thao tác đi qua đúng đường nghiệp vụ thật (IPN, reconciliation, refund worker):
 * không có đường ghi trực tiếp vào payments/ledger.
 */
@ApiExcludeController()
@ApiTags("demo")
@ApiBearerAuth()
@Roles("ADMIN")
@Controller("demo")
export class DemoController {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly repo: PaymentRepository,
    private readonly core: MockGatewayCore,
    private readonly gateway: MockGatewayService,
  ) {}

  private guard(user: AuthUser): void {
    if (!this.env.DEMO_TOOLS_ENABLED || !this.gateway.enabled)
      throw new ProblemException("NOT_FOUND", 404, "Not found");
    if (user.organizerId !== undefined)
      throw new ProblemException("FORBIDDEN", 403, "Platform-wide ADMIN required");
  }

  @Get("scenarios")
  @ApiOperation({ summary: "Danh sách kịch bản có tên của cổng giả" })
  scenarios(@CurrentUser() user: AuthUser) {
    this.guard(user);
    return {
      items: SCENARIO_NAMES.map((name) => ({
        name,
        label: SCENARIOS[name].label,
        description: SCENARIOS[name].description,
        demonstrates: SCENARIOS[name].demonstrates,
        ipn: SCENARIOS[name].ipn,
        browser_return: SCENARIOS[name].browserReturn,
      })),
    };
  }

  @Get("payments")
  @ApiOperation({
    summary:
      "Payment kèm sổ của cổng giả (giao dịch, nhật ký IPN, hoàn tiền) và chênh lệch đối soát",
  })
  async payments(@CurrentUser() user: AuthUser, @Query() q: PaymentsQuery) {
    this.guard(user);
    const { rows } = await this.repo.pool.query<{
      id: string;
      purpose: string;
      ref_id: string;
      provider: string;
      status: string;
      amount_vnd: string;
      paid_at: Date | null;
      created_at: Date;
      expires_at: Date;
      event_id: string;
    }>(
      `SELECT id,purpose,ref_id,provider,status,amount_vnd::text,paid_at,created_at,expires_at,event_id FROM payments
       WHERE ($1::uuid IS NULL OR (purpose='ORDER' AND ref_id=$1::uuid))
         AND ($2::uuid IS NULL OR (purpose='RESALE' AND ref_id=$2::uuid))
       ORDER BY id DESC LIMIT $3`,
      [q.order_id ?? null, q.resale_order_id ?? null, q.limit ?? 20],
    );
    const items = [];
    for (const p of rows) {
      const gateway = p.provider === "MOCK" ? await this.core.findByPayment(p.id) : null;
      const refunds = await this.repo.pool.query(
        "SELECT id,status,amount_vnd::text,attempts,last_error,provider_refund_id,created_at FROM refunds WHERE payment_id=$1::uuid",
        [p.id],
      );
      const discrepancies = await this.repo.pool.query(
        "SELECT kind,resolution,local_status,gateway_status,local_amount_vnd::text,gateway_amount_vnd::text,seen_count,last_seen_at FROM payment_reconciliation_discrepancies WHERE payment_id=$1::uuid ORDER BY created_at",
        [p.id],
      );
      items.push({
        payment: {
          ...p,
          order_id: p.purpose === "ORDER" ? p.ref_id : null,
          resale_order_id: p.purpose === "RESALE" ? p.ref_id : null,
        },
        gateway: gateway && {
          status: gateway.status,
          scenario: gateway.scenario,
          response_code: gateway.response_code,
          transaction_status: gateway.transaction_status,
          transaction_no: gateway.transaction_no,
          amount_vnd: gateway.amount_vnd,
          paid_amount_vnd: gateway.paid_amount_vnd,
          ipn_mode: gateway.ipn_mode,
          ipn_due_at: gateway.ipn_due_at,
          ipn_attempts: gateway.ipn_attempts,
          ipn_last_rsp: gateway.ipn_last_rsp,
          ipn_delivered_at: gateway.ipn_delivered_at,
          ipn_log: await this.core.ipnLog(gateway.txn_ref),
          refunds: await this.core.refunds(gateway.txn_ref),
        },
        refunds: refunds.rows,
        discrepancies: discrepancies.rows,
      });
    }
    return { items };
  }

  @Post("payments/:id/decide")
  @HttpCode(200)
  @ApiOperation({
    summary: "Chọn kịch bản cho một payment (như bấm nút trên trang giả); IPN đi qua đường thật",
  })
  async decide(
    @CurrentUser() user: AuthUser,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: DecideDto,
  ) {
    this.guard(user);
    const txn = await this.gateway.ensureTransaction(id.toLowerCase());
    const result = await this.gateway.decide(txn.txn_ref, body.scenario);
    if (!result.ok) throw new ProblemException("MOCK_GATEWAY_" + result.code, 409, result.message);
    return {
      scenario: result.txn.scenario,
      status: result.txn.status,
      replayed: result.replayed,
      ipn_mode: result.txn.ipn_mode,
      ipn_last_rsp: result.txn.ipn_last_rsp,
    };
  }

  @Post("payments/:id/ipn")
  @HttpCode(200)
  @ApiOperation({ summary: "Gửi lại IPN ngay (callback đến trễ hoặc lặp)" })
  async redeliver(@CurrentUser() user: AuthUser, @Param("id", ParseUUIDPipe) id: string) {
    this.guard(user);
    const txn = await this.core.findByPayment(id.toLowerCase());
    if (!txn || txn.status === "CREATED")
      throw new ProblemException("NO_GATEWAY_RESULT", 409, "Giao dịch chưa có kết cục tại cổng");
    await this.core.requestRedelivery(txn.txn_ref);
    const row = await this.gateway.deliver(txn.txn_ref);
    return { ipn_last_rsp: row?.ipn_last_rsp ?? null, ipn_attempts: row?.ipn_attempts ?? null };
  }

  @Post("payments/:id/age")
  @HttpCode(200)
  @ApiOperation({
    summary:
      "Lùi thời gian một payment MOCK đang PENDING để đối soát coi như đã quá hạn (không ghi trạng thái nghiệp vụ)",
  })
  async age(
    @CurrentUser() user: AuthUser,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: AgeDto,
  ) {
    this.guard(user);
    const minutes = body.minutes ?? 60;
    const rows = await this.repo.pool.query<{ id: string }>(
      `UPDATE payments SET created_at=created_at-($2*interval '1 minute'),expires_at=expires_at-($2*interval '1 minute'),
         last_reconciled_at=NULL,updated_at=now()
       WHERE id=$1::uuid AND provider='MOCK' AND status='PENDING' RETURNING id`,
      [id.toLowerCase(), minutes],
    );
    if (!rows.rows[0])
      throw new ProblemException(
        "NOT_AGEABLE",
        409,
        "Chỉ payment MOCK đang PENDING mới lùi giờ được",
      );
    return { shifted_minutes: minutes };
  }

  @Get("gateway-settings")
  @ApiOperation({ summary: "Cấu hình chạy của cổng giả" })
  async settings(@CurrentUser() user: AuthUser) {
    this.guard(user);
    return this.core.settings();
  }

  @Put("gateway-settings")
  @ApiOperation({ summary: "Đổi kết cục hoàn tiền / độ trễ IPN của cổng giả" })
  async updateSettings(@CurrentUser() user: AuthUser, @Body() body: SettingsDto) {
    this.guard(user);
    return this.core.updateSettings(body);
  }

  @Get("settlement-report")
  @ApiOperation({ summary: "Báo cáo đối soát do cổng giả lập (tổng thu, hoàn, phí, thực nhận)" })
  async report(@CurrentUser() user: AuthUser, @Query() q: ReportQuery) {
    this.guard(user);
    const to = q.to ? new Date(q.to) : new Date();
    const from = q.from ? new Date(q.from) : new Date(to.getTime() - 24 * 3600 * 1000);
    if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || from >= to)
      throw new ProblemException("INVALID_PERIOD", 400, "from/to không hợp lệ");
    return this.core.settlementReport(from, to);
  }
}
