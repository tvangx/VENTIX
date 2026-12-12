import { Inject, Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";
import { Logger, ProblemException } from "@ticketing/common";
import { newMessage } from "@ticketing/event-contracts";
import { OutboxService } from "@ticketing/outbox-inbox";
import { uuidv7 } from "uuidv7";
import { ENV, LOGGER } from "../../app.tokens";
import { Env, MOCK_GATEWAY_TMN_CODE } from "../../config/env.schema";
import { PaymentPurpose, PaymentRepository, PaymentTransaction } from "./payment.repository";
import { MockAdapter } from "./mock-adapter";
import { VnpayAdapter } from "./vnpay-adapter";
import { MetricsService } from "../../metrics/metrics";
import { IPaymentAdapter, Notification, Provider } from "./payment-adapter";
import { MockGatewayCore } from "../mock-gateway/mock-gateway.core";
import { MockGatewayAdapter } from "../mock-gateway/mock-gateway.adapter";
import { lockRefundEvent, refundCancelledPayment } from "../refunds/refund.handler";

export const IPN_CODES = {
  "00": "Confirm Success",
  "01": "Order not found",
  "02": "Order already confirmed",
  "04": "Invalid amount",
  "97": "Invalid signature",
  "99": "Unknown error",
} as const;
export type IpnCode = keyof typeof IPN_CODES;
@Injectable()
export class PaymentService {
  /** Cổng giả kiểu cũ: tự trả kết quả sau độ trễ (MOCK_GATEWAY_FLOW=auto). */
  readonly mock: MockAdapter;
  /** Cổng giả mô phỏng VNPay đầy đủ (MOCK_GATEWAY_FLOW=interactive). */
  readonly mockGateway: MockGatewayAdapter;
  readonly vnpay: VnpayAdapter;
  readonly confirmOnReturnEnabled: boolean;
  constructor(
    @Inject(PaymentRepository) private readonly repo: PaymentRepository,
    @Inject(ENV) private readonly env: Env,
    @Inject(LOGGER) private readonly logger: Logger,
    private readonly metrics: MetricsService,
    private readonly gateway: MockGatewayCore,
  ) {
    this.mockGateway = new MockGatewayAdapter(env, gateway);
    this.confirmOnReturnEnabled = env.VNPAY_CONFIRM_ON_RETURN;
    this.mock = new MockAdapter(
      {
        minDelayMs: env.MOCK_DELAY_MS,
        maxDelayMs: env.MOCK_MAX_DELAY_MS,
        successRate: env.MOCK_SUCCESS_RATE,
        outcome: env.MOCK_OUTCOME,
        duplicate: env.MOCK_DUPLICATE_IPN,
        refundFailureRate: env.MOCK_REFUND_FAILURE_RATE,
        refundOutcome: env.MOCK_REFUND_OUTCOME,
      },
      undefined,
      {
        find: async (input) =>
          (
            await repo.pool.query(
              "SELECT id FROM mock_refund_receipts WHERE id=$1::uuid AND payment_id=$2::uuid AND amount_vnd=$3",
              [input.refundId, input.paymentId, input.amountVnd],
            )
          ).rowCount === 1,
        save: async (input) => {
          await repo.pool.query(
            "INSERT INTO mock_refund_receipts(id,payment_id,amount_vnd) VALUES($1::uuid,$2::uuid,$3) ON CONFLICT(id) DO NOTHING",
            [input.refundId, input.paymentId, input.amountVnd],
          );
          const row = await repo.pool.query(
            "SELECT id FROM mock_refund_receipts WHERE id=$1::uuid AND payment_id=$2::uuid AND amount_vnd=$3",
            [input.refundId, input.paymentId, input.amountVnd],
          );
          if (row.rowCount !== 1) throw new Error("MOCK_REFUND_KEY_REUSED");
        },
      },
    );
    this.vnpay = new VnpayAdapter({
      tmnCode: env.VNPAY_TMN_CODE,
      secret: env.VNPAY_HASH_SECRET,
      returnUrl: env.VNPAY_RETURN_URL,
      paymentUrl: env.VNPAY_PAYMENT_URL,
      refundUrl: env.VNPAY_REFUND_URL,
      refundEnabled: env.VNPAY_REFUND_ENABLED,
      queryEnabled: env.VNPAY_ENABLED,
      refundIp: env.VNPAY_REFUND_IP,
      refundTimeoutMs: env.VNPAY_REFUND_TIMEOUT_MS,
    });
  }
  /** Adapter của một provider theo chế độ hiện hành (dùng cho tạo link, đối soát, hoàn tiền). */
  adapterFor(provider: Provider): IPaymentAdapter {
    if (provider === "VNPAY") return this.vnpay;
    return this.env.MOCK_GATEWAY_FLOW === "interactive" ? this.mockGateway : this.mock;
  }
  /** Return/IPN: cổng giả và VNPay thật dùng chung đường dẫn; phân biệt bằng vnp_TmnCode (chữ ký vẫn phải đúng khóa của bên đó). */
  private callbackTarget(query: unknown): { provider: Provider; adapter: VnpayAdapter } {
    const tmn =
      typeof query === "object" && query !== null
        ? (query as Record<string, unknown>).vnp_TmnCode
        : undefined;
    if (
      tmn === MOCK_GATEWAY_TMN_CODE &&
      this.env.MOCK_PAYMENT_ENABLED &&
      this.env.MOCK_GATEWAY_FLOW === "interactive"
    )
      return { provider: "MOCK", adapter: this.mockGateway };
    return { provider: "VNPAY", adapter: this.vnpay };
  }
  /** Xử lý IPN (GET từ cổng): xác thực chữ ký rồi ghi nhận qua receive(); trả mã theo tài liệu VNPay. */
  async handleIpn(query: unknown, traceId: string): Promise<{ RspCode: IpnCode; Message: string }> {
    const target = this.callbackTarget(query);
    const notification = target.adapter.verifyIpn(query);
    let code: IpnCode = "97";
    if (notification) {
      try {
        code = await this.receive(target.provider, notification, traceId);
      } catch {
        code = "99";
      }
    }
    return { RspCode: code, Message: IPN_CODES[code] };
  }
  /** Return URL: xác thực chữ ký; chỉ ghi nhận khi VNPAY_CONFIRM_ON_RETURN=true (dự phòng khi IPN chưa tới). */
  async handleReturn(
    query: unknown,
    traceId: string,
  ): Promise<{ signature_valid: boolean; provider_succeeded: boolean }> {
    const target = this.callbackTarget(query);
    const result = target.adapter.verifyReturn(query);
    if (result && this.confirmOnReturnEnabled) {
      try {
        await this.receive(target.provider, result, traceId);
      } catch {
        // Fallback confirmation is best-effort; IPN or retry remains authoritative.
      }
    }
    return { signature_valid: result !== null, provider_succeeded: result?.succeeded ?? false };
  }
  async create(
    user: string,
    key: string,
    orderId: string,
    provider: Provider,
    ip: string,
    traceId: string,
    purpose: PaymentPurpose = "ORDER",
  ): Promise<{ redirect_url: string }> {
    if (!key || key.length > 200 || !/^[\x21-\x7e]+$/.test(key))
      throw new ProblemException(
        "INVALID_IDEMPOTENCY_KEY",
        400,
        "Idempotency-Key is required (1-200 visible ASCII characters)",
      );
    const hash = createHash("sha256")
      // Giữ fingerprint ORDER cũ để replay các payment đã tạo trước T-405.
      .update(
        JSON.stringify({ user, orderId, provider, ...(purpose === "RESALE" ? { purpose } : {}) }),
      )
      .digest("hex");
    return this.repo.db.transaction(async (exec) => {
      const tx = new PaymentTransaction(exec);
      await tx.lockKey(key);
      const old = await tx.previous(key);
      if (old) {
        if (old.request_hash !== hash || old.user_id !== user)
          throw new ProblemException(
            "IDEMPOTENCY_KEY_REUSED",
            422,
            "Key belongs to another request",
          );
        return { redirect_url: old.redirect_url };
      }
      const payable = await tx.payable(orderId, purpose);
      const dbNow = await tx.now();
      if (!payable)
        throw new ProblemException("ORDER_NOT_READY", 409, "Order is not ready for payment");
      if (payable.user_id !== user)
        throw new ProblemException("PAYMENT_FORBIDDEN", 403, "Order belongs to another user");
      if (payable.status !== "READY" || payable.expires_at <= dbNow)
        throw new ProblemException("PAYABLE_EXPIRED", 409, "Payment window has closed");
      if (await tx.hasActive(orderId, purpose))
        throw new ProblemException(
          "PAYMENT_ALREADY_ACTIVE",
          409,
          "A payment is already pending or succeeded",
        );
      if (provider === "VNPAY" && !this.env.VNPAY_ENABLED)
        throw new ProblemException("PROVIDER_UNAVAILABLE", 503, "VNPay is not configured");
      if (provider === "MOCK" && !this.env.MOCK_PAYMENT_ENABLED)
        throw new ProblemException("PROVIDER_UNAVAILABLE", 503, "Mock payment gateway is disabled");
      const amountVnd = Number(payable.amount_vnd);
      if (
        !Number.isSafeInteger(amountVnd) ||
        amountVnd <= 0 ||
        (provider === "VNPAY" && amountVnd > 9999999999)
      )
        throw new ProblemException(
          "INVALID_PAYMENT_AMOUNT",
          422,
          "Amount cannot be represented by provider",
        );
      const id = uuidv7();
      const link = this.adapterFor(provider).createPayment({
        paymentId: id,
        amountVnd,
        createdAt: dbNow,
        expiresAt: payable.expires_at,
        ipAddress: ip,
      });
      await tx.insert({
        id,
        order: orderId,
        purpose,
        user,
        payable,
        provider,
        amount: amountVnd,
        key,
        hash,
        link,
        trace: traceId,
      });
      return { redirect_url: link.redirect_url };
    });
  }
  async receive(provider: Provider, data: Notification, traceId: string): Promise<IpnCode> {
    const code = await this.repo.db.transaction<IpnCode>(async (exec) => {
      const [event] = await exec.query<{ event_id: string }>(
        "SELECT event_id FROM payments WHERE id=$1::uuid",
        [data.paymentId],
      );
      if (event) await lockRefundEvent(exec, event.event_id);
      const tx = new PaymentTransaction(exec);
      const p = await tx.payment(data.paymentId);
      if (!p || p.provider !== provider) return "01";
      // Cổng báo đã thu tiền sau khi payment bị đóng vì hết hạn: vẫn phải ghi nhận (ADR-0036).
      const lateSuccess = p.status === "EXPIRED" && data.succeeded;
      if (BigInt(p.amount_vnd) !== BigInt(data.amountVnd)) {
        // Số tiền lệch cần người xử lý: mở lại để đối soát ghi AMOUNT_MISMATCH.
        if (lateSuccess) await tx.reopen(p);
        return "04";
      }
      if (p.status !== "PENDING" && !lateSuccess) return "02";
      // Failed VNPay payments can use TransactionNo=0. Scope that sentinel to the payment.
      const txnId = `${provider}:${data.providerTxnId === "0" ? `${p.id}:0` : data.providerTxnId}`;
      if (!(await tx.record(p, data, txnId))) return "99";
      await tx.transition(p, data);
      const base = {
        payment_id: p.id,
        purpose: p.purpose,
        ...(p.purpose === "RESALE" ? { resale_order_id: p.ref_id } : { order_id: p.ref_id }),
      };
      const message = data.succeeded
        ? newMessage(
            "PaymentSucceeded",
            {
              ...base,
              amount_vnd: data.amountVnd,
              provider,
              provider_txn_id: data.providerTxnId,
              paid_at: data.paidAt.toISOString(),
            },
            { trace_id: traceId },
          )
        : newMessage("PaymentFailed", { ...base, reason: data.reason }, { trace_id: traceId });
      await new OutboxService().add(exec, message, p.ref_id);
      if (data.succeeded && p.purpose === "ORDER")
        await refundCancelledPayment(exec, p.event_id, traceId, p.ref_id);
      return "00";
    });
    this.metrics.paymentResults.inc({ provider, code });
    this.logger.info(
      { payment_id: data.paymentId, provider, code, request_id: traceId, trace_id: traceId },
      "payment callback processed",
    );
    return code;
  }
}
