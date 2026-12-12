import { createHmac, timingSafeEqual } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { Logger, ProblemException } from "@ticketing/common";
import { ENV, LOGGER } from "../../app.tokens";
import { Env } from "../../config/env.schema";
import { PaymentRepository } from "../payments/payment.repository";
import { PaymentService } from "../payments/payment.service";
import { checkoutPage, errorPage, resultPage } from "./mock-gateway.html";
import { GatewayTxn, MockGatewayCore } from "./mock-gateway.core";
import { isScenario, ScenarioName, SCENARIOS } from "./scenarios";

export interface CheckoutView {
  status: number;
  html: string;
}
export interface DecisionView {
  status: number;
  html: string;
}

/** Điều phối cổng giả: trang thanh toán, chọn kịch bản, gửi IPN (kể cả retry kiểu VNPay). */
@Injectable()
export class MockGatewayService {
  constructor(
    private readonly core: MockGatewayCore,
    private readonly payments: PaymentService,
    private readonly repo: PaymentRepository,
    @Inject(ENV) private readonly env: Env,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  /** Cổng giả chỉ tồn tại khi mode=mock (hoặc cờ cũ MOCK_PAYMENT_ENABLED) và chạy kiểu interactive. */
  get enabled(): boolean {
    return this.env.MOCK_PAYMENT_ENABLED && this.env.MOCK_GATEWAY_FLOW === "interactive";
  }
  assertEnabled(): void {
    if (!this.enabled) throw new ProblemException("NOT_FOUND", 404, "Not found");
  }

  private token(txnRef: string): string {
    return createHmac("sha256", this.env.MOCK_GATEWAY_HASH_SECRET)
      .update(`decide:${txnRef}`)
      .digest("hex");
  }
  private tokenValid(txnRef: string, token: unknown): boolean {
    if (typeof token !== "string" || !/^[a-f\d]{64}$/.test(token)) return false;
    return timingSafeEqual(Buffer.from(token, "hex"), Buffer.from(this.token(txnRef), "hex"));
  }
  private decideAction(): string {
    return `${this.env.MOCK_GATEWAY_PUBLIC_URL.replace(/\/+$/, "")}/paymentv2/decide`;
  }

  async checkout(query: unknown): Promise<CheckoutView> {
    this.assertEnabled();
    const result = await this.core.openCheckout(query);
    if (!result.ok) return { status: 400, html: errorPage(result.code, result.message) };
    return {
      status: 200,
      html: checkoutPage(result.txn, this.token(result.txn.txn_ref), this.decideAction()),
    };
  }

  /** Người dùng bấm một kịch bản trên trang giả. */
  async decideFromPage(form: Record<string, unknown>): Promise<DecisionView> {
    this.assertEnabled();
    const ref = typeof form.txn_ref === "string" ? form.txn_ref.toLowerCase() : "";
    if (!this.tokenValid(ref, form.token) || !isScenario(form.scenario))
      return { status: 400, html: errorPage("97", "Yêu cầu không hợp lệ") };
    const outcome = await this.decide(ref, form.scenario);
    if (!outcome.ok) return { status: 409, html: errorPage("11", outcome.message) };
    const spec = outcome.txn.scenario ? SCENARIOS[outcome.txn.scenario] : null;
    const returnTo = spec?.browserReturn ? this.core.returnUrl(outcome.txn) : null;
    return { status: 200, html: resultPage(outcome.txn, returnTo, outcome.replayed) };
  }

  /** Chọn kịch bản (từ trang giả hoặc API demo) rồi gửi IPN theo kịch bản. */
  async decide(
    txnRef: string,
    scenario: ScenarioName,
  ): Promise<
    { ok: true; txn: GatewayTxn; replayed: boolean } | { ok: false; code: string; message: string }
  > {
    const result = await this.core.decide(txnRef, scenario);
    if (!result.ok) return result;
    if (result.replayed) return result;
    if (result.txn.ipn_mode === "NONE") return result;
    let txn = result.txn;
    if (txn.ipn_mode === "IMMEDIATE" || txn.ipn_mode === "DUPLICATE") {
      // Lỗi gửi IPN không làm hỏng kết cục; worker sẽ gửi lại theo lịch retry.
      txn = (await this.deliver(txn.txn_ref).catch(() => null)) ?? txn;
    }
    return { ok: true, txn, replayed: false };
  }

  /**
   * Gửi IPN của một giao dịch (hoặc giao dịch tới hạn bất kỳ). Trả dòng sau khi ghi nhận; null nếu không có việc.
   * IPN đi qua đúng PaymentService.handleIpn như request HTTP thật (chỉ bỏ qua tầng mạng).
   */
  async deliver(txnRef?: string): Promise<GatewayTxn | null> {
    const claimed = await this.core.claimIpn(txnRef);
    if (!claimed) return null;
    const sends = claimed.ipn_mode === "DUPLICATE" && claimed.ipn_attempts === 0 ? 2 : 1;
    const params = this.core.callbackParams(claimed);
    const results: { rspCode: string; message: string }[] = [];
    for (let i = 0; i < sends; i += 1) {
      try {
        const rsp = await this.payments.handleIpn(params, `mock-gateway-${claimed.txn_ref}`);
        results.push({ rspCode: rsp.RspCode, message: rsp.Message });
      } catch (error) {
        results.push({ rspCode: "99", message: error instanceof Error ? error.message : "error" });
      }
    }
    const row = await this.core.recordIpn(claimed, results);
    this.logger.info(
      {
        request_id: `mock-gateway-${claimed.txn_ref}`,
        trace_id: `mock-gateway-${claimed.txn_ref}`,
        txn_ref: claimed.txn_ref,
        responses: results.map((r) => r.rspCode),
      },
      "mock gateway IPN delivered",
    );
    return row;
  }

  /** Worker: gửi mọi IPN tới hạn (lịch trễ + retry). */
  async tick(): Promise<number> {
    let sent = 0;
    // Giới hạn mỗi vòng để không chiếm worker khi có nhiều dòng.
    for (let i = 0; i < 20; i += 1) {
      if (!(await this.deliver())) break;
      sent += 1;
    }
    return sent;
  }

  /** API demo: mở giao dịch tại cổng (nếu khách chưa mở trang) rồi trả dòng gateway. */
  async ensureTransaction(paymentId: string): Promise<GatewayTxn> {
    const { rows } = await this.repo.pool.query<{ provider: string; redirect_url: string }>(
      "SELECT provider,redirect_url FROM payments WHERE id=$1::uuid",
      [paymentId],
    );
    const payment = rows[0];
    if (!payment) throw new ProblemException("PAYMENT_NOT_FOUND", 404, "Payment not found");
    if (payment.provider !== "MOCK" || !this.enabled)
      throw new ProblemException(
        "NOT_MOCK_PAYMENT",
        409,
        "Payment does not belong to the mock gateway",
      );
    const url = new URL(payment.redirect_url);
    const opened = await this.core.openCheckout(Object.fromEntries(url.searchParams));
    if (!opened.ok) throw new ProblemException("MOCK_GATEWAY_REJECTED", 422, opened.message);
    return opened.txn;
  }
}
