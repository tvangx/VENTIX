import { Env, MOCK_GATEWAY_TMN_CODE } from "../../config/env.schema";
import { CreatePayment, PaymentLink, RefundInput, RefundResult } from "../payments/payment-adapter";
import { VnpayAdapter } from "../payments/vnpay-adapter";
import { MockGatewayCore } from "./mock-gateway.core";

/**
 * Adapter phía merchant cho cổng giả. Dùng NGUYÊN code VnpayAdapter (tạo URL, ký, xác thực return/IPN, querydr, refund);
 * chỉ khác: URL thanh toán trỏ về trang giả, khóa là khóa của cổng giả, và "mạng" là lời gọi trong process.
 * Khác biệt duy nhất về hành vi: reconcileRefund hỏi được sổ hoàn tiền của cổng giả (VNPay thật không cho tra theo RequestId).
 */
export class MockGatewayAdapter extends VnpayAdapter {
  constructor(
    env: Env,
    private readonly core: MockGatewayCore,
  ) {
    super(
      {
        tmnCode: MOCK_GATEWAY_TMN_CODE,
        secret: env.MOCK_GATEWAY_HASH_SECRET,
        returnUrl: env.VNPAY_RETURN_URL,
        paymentUrl: `${env.MOCK_GATEWAY_PUBLIC_URL.replace(/\/+$/, "")}/paymentv2/vpcpay.html`,
        // Chỉ là nhãn để qua kiểm tra allowlist; transport không bao giờ ra mạng.
        refundUrl: "https://sandbox.vnpayment.vn/merchant_webapi/api/transaction",
        refundEnabled: true,
        queryEnabled: true,
        refundIp: env.VNPAY_REFUND_IP,
        refundTimeoutMs: env.VNPAY_REFUND_TIMEOUT_MS,
      },
      undefined,
      core.transport,
    );
  }
  override createPayment(input: CreatePayment): PaymentLink {
    // payments.mock_data bắt buộc khác NULL với provider MOCK; luồng tương tác không cần dữ liệu định sẵn.
    return { ...super.createPayment(input), mockData: { flow: "interactive" } };
  }
  override reconcileRefund(input: RefundInput): Promise<RefundResult> {
    return this.core.reconcileRefund(input);
  }
}
