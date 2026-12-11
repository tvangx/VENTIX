export type Provider = "VNPAY" | "MOCK";
export interface CreatePayment {
  paymentId: string;
  amountVnd: number;
  expiresAt: Date;
  createdAt: Date;
  ipAddress: string;
}
export interface Notification {
  paymentId: string;
  amountVnd: number;
  providerTxnId: string;
  succeeded: boolean;
  paidAt: Date;
  reason: string;
}
export interface PaymentLink {
  redirect_url: string;
  mock?: { dueAt: string; notification: Notification; duplicate: boolean };
  /** payments.mock_data cho cổng giả tương tác (cột bắt buộc khác NULL khi provider=MOCK). */
  mockData?: Record<string, unknown>;
}
export interface IPaymentAdapter {
  createPayment(input: CreatePayment): PaymentLink;
  verifyReturn(input: unknown): Notification | null;
  verifyIpn(input: unknown): Notification | null;
  refund(input: RefundInput): Promise<RefundResult>;
  reconcileRefund(input: RefundInput): Promise<RefundResult>;
  /** Hỏi cổng về trạng thái một payment (VNPay querydr). Không ghi DB; kết quả đi qua đường IPN. */
  queryPayment(input: QueryPaymentInput): Promise<GatewayPaymentState>;
}

export interface QueryPaymentInput {
  paymentId: string;
  amountVnd: number;
  /** vnp_CreateDate của lần tạo link (yyyyMMddHHmmss GMT+7); chỉ VNPay dùng. */
  transactionDate: string;
  /** Chỉ MOCK dùng: payments.mock_data. */
  mockData?: unknown;
}
export type GatewayPaymentState =
  | { status: "PAID"; amountVnd: number; providerTxnId: string; paidAt: Date; reason: string }
  | { status: "FAILED"; amountVnd: number; providerTxnId: string; paidAt: Date; reason: string }
  | { status: "PENDING" }
  | { status: "NOT_FOUND" }
  /** Cổng báo trạng thái cần người xử lý (đảo giao dịch, nghi gian lận): không tự áp dụng. */
  | { status: "ATTENTION"; code: string }
  | { status: "UNKNOWN"; code: string };

export interface RefundInput {
  refundId: string;
  paymentId: string;
  amountVnd: number;
  transactionDate: string;
  providerTxnId: string;
  sentAt: Date;
  actorId: string;
}
export type RefundResult =
  | { status: "SUCCEEDED"; providerRefundId: string }
  | { status: "NOT_PERFORMED"; code: string }
  | { status: "UNKNOWN"; code: string };
