/**
 * Kịch bản có tên của cổng giả (ADR-0035). Mỗi kịch bản là một kết cục xác định, không dùng random,
 * mô phỏng đúng một tình huống thật của VNPay để demo luồng tiền và đối soát.
 */
export const SCENARIO_NAMES = [
  "SUCCESS",
  "INSUFFICIENT_FUNDS",
  "USER_CANCELLED",
  "SUCCESS_DUPLICATE_IPN",
  "SUCCESS_IPN_DELAYED",
  "SUCCESS_IPN_LOST",
  "AMOUNT_MISMATCH",
  "REVERSAL",
] as const;
export type ScenarioName = (typeof SCENARIO_NAMES)[number];

export type IpnMode = "NONE" | "IMMEDIATE" | "DELAYED" | "DUPLICATE";
export type GatewayTxnStatus = "CREATED" | "PAID" | "FAILED" | "REVERSED";

export interface ScenarioSpec {
  name: ScenarioName;
  label: string;
  description: string;
  /** Tình trạng giao dịch tại cổng sau khi khách bấm. */
  status: Exclude<GatewayTxnStatus, "CREATED">;
  responseCode: string;
  transactionStatus: string;
  ipn: IpnMode;
  /** Trình duyệt khách có được chuyển về vnp_ReturnUrl kèm tham số đã ký hay không. */
  browserReturn: boolean;
  /** Cổng đã thu số tiền khác với số tiền đơn. */
  amountDelta: "NONE" | "UNDERPAID";
  /** Nên dùng để minh hoạ phần nào của luồng tiền. */
  demonstrates: string;
}

export const SCENARIOS: Record<ScenarioName, ScenarioSpec> = {
  SUCCESS: {
    name: "SUCCESS",
    label: "Thanh toán thành công",
    description: "Cổng báo 00/00, gửi IPN ngay, khách được chuyển về cửa hàng.",
    status: "PAID",
    responseCode: "00",
    transactionStatus: "00",
    ipn: "IMMEDIATE",
    browserReturn: true,
    amountDelta: "NONE",
    demonstrates: "Đơn xác nhận, vé phát hành, ghi nhận phải thu cổng + doanh thu + giữ escrow.",
  },
  INSUFFICIENT_FUNDS: {
    name: "INSUFFICIENT_FUNDS",
    label: "Thất bại: không đủ số dư (51)",
    description: "Cổng báo 51/02, IPN thất bại, khách về cửa hàng thấy lỗi.",
    status: "FAILED",
    responseCode: "51",
    transactionStatus: "02",
    ipn: "IMMEDIATE",
    browserReturn: true,
    amountDelta: "NONE",
    demonstrates: "PaymentFailed, đơn không xác nhận, không có bút toán doanh thu.",
  },
  USER_CANCELLED: {
    name: "USER_CANCELLED",
    label: "Khách huỷ giao dịch (24)",
    description: "Cổng báo 24/02 khi khách bấm huỷ.",
    status: "FAILED",
    responseCode: "24",
    transactionStatus: "02",
    ipn: "IMMEDIATE",
    browserReturn: true,
    amountDelta: "NONE",
    demonstrates: "Thanh toán thất bại do khách huỷ; đơn vẫn thanh toán lại được nếu chưa hết hạn.",
  },
  SUCCESS_DUPLICATE_IPN: {
    name: "SUCCESS_DUPLICATE_IPN",
    label: "Thành công, IPN gửi hai lần",
    description: "Cổng gửi cùng một IPN hai lần liên tiếp (như retry thật).",
    status: "PAID",
    responseCode: "00",
    transactionStatus: "00",
    ipn: "DUPLICATE",
    browserReturn: true,
    amountDelta: "NONE",
    demonstrates: "Idempotency: lần 2 nhận RspCode 02, không phát event/bút toán thứ hai.",
  },
  SUCCESS_IPN_DELAYED: {
    name: "SUCCESS_IPN_DELAYED",
    label: "Thành công, IPN đến trễ",
    description:
      "Khách đã trả tiền nhưng IPN chỉ tới sau MOCK_GATEWAY_IPN_DELAY_SEC giây; trình duyệt không được chuyển về.",
    status: "PAID",
    responseCode: "00",
    transactionStatus: "00",
    ipn: "DELAYED",
    browserReturn: false,
    amountDelta: "NONE",
    demonstrates:
      "Đơn nằm PENDING một lúc rồi tự xác nhận khi IPN tới (hoặc khi đối soát chạy trước).",
  },
  SUCCESS_IPN_LOST: {
    name: "SUCCESS_IPN_LOST",
    label: "Thành công, IPN thất lạc",
    description:
      "Khách đã bị trừ tiền, IPN không bao giờ tới và khách đóng trình duyệt. Chỉ đối soát (querydr) mới phát hiện.",
    status: "PAID",
    responseCode: "00",
    transactionStatus: "00",
    ipn: "NONE",
    browserReturn: false,
    amountDelta: "NONE",
    demonstrates:
      "Payment kẹt PENDING; chạy đối soát cổng → STATUS_MISMATCH được sửa qua đường IPN.",
  },
  AMOUNT_MISMATCH: {
    name: "AMOUNT_MISMATCH",
    label: "Cổng thu sai số tiền",
    description:
      "Cổng thu ít hơn số tiền đơn 1.000đ (hoặc nhiều hơn 1.000đ nếu đơn nhỏ). IPN bị từ chối RspCode 04.",
    status: "PAID",
    responseCode: "00",
    transactionStatus: "00",
    ipn: "IMMEDIATE",
    browserReturn: false,
    amountDelta: "UNDERPAID",
    demonstrates: "Không tự áp dụng số tiền lệch; đối soát ghi AMOUNT_MISMATCH mở để người xử lý.",
  },
  REVERSAL: {
    name: "REVERSAL",
    label: "Giao dịch đảo (04): đã trừ tiền nhưng không thành công",
    description: "Cổng đánh dấu giao dịch đảo, không gửi IPN.",
    status: "REVERSED",
    responseCode: "00",
    transactionStatus: "04",
    ipn: "NONE",
    browserReturn: false,
    amountDelta: "NONE",
    demonstrates: "Đối soát ghi GATEWAY_ATTENTION mở, không tự áp dụng; cần người xem.",
  },
};

export function isScenario(value: unknown): value is ScenarioName {
  return typeof value === "string" && (SCENARIO_NAMES as readonly string[]).includes(value);
}

/** Số tiền cổng thực thu cho kịch bản (VND, số nguyên dương). */
export function paidAmount(spec: ScenarioSpec, expected: number): number {
  if (spec.amountDelta === "NONE") return expected;
  return expected > 1000 ? expected - 1000 : expected + 1000;
}
