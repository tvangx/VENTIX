import { randomUUID, timingSafeEqual } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { uuidv7 } from "uuidv7";
import { ENV } from "../../app.tokens";
import { Env, MOCK_GATEWAY_TMN_CODE } from "../../config/env.schema";
import { RefundInput, RefundResult } from "../payments/payment-adapter";
import { PaymentRepository } from "../payments/payment.repository";
import {
  gmt7,
  parseGmt7,
  pipeSignature,
  QUERY_REQUEST_FIELDS,
  QUERY_RESPONSE_FIELDS,
  REFUND_REQUEST_FIELDS,
  REFUND_RESPONSE_FIELDS,
  VnpayAdapter,
} from "../payments/vnpay-adapter";
import {
  GatewayTxnStatus,
  IpnMode,
  ScenarioName,
  ScenarioSpec,
  SCENARIOS,
  paidAmount,
} from "./scenarios";

/** Dòng giao dịch trong sổ của cổng giả. BIGINT được pg trả về dạng chuỗi. */
export type GatewayTxn = {
  txn_ref: string;
  payment_id: string;
  amount_vnd: string;
  paid_amount_vnd: string | null;
  order_info: string;
  create_date: string;
  expire_at: Date;
  return_url: string;
  status: GatewayTxnStatus;
  scenario: ScenarioName | null;
  response_code: string | null;
  transaction_status: string | null;
  transaction_no: string | null;
  bank_code: string | null;
  pay_date: Date | null;
  ipn_mode: IpnMode;
  ipn_due_at: Date | null;
  ipn_attempts: number;
  ipn_last_rsp: string | null;
  ipn_last_at: Date | null;
  ipn_delivered_at: Date | null;
  created_at: Date;
};
export type GatewayRefund = {
  request_id: string;
  txn_ref: string;
  amount_vnd: string;
  refund_txn_no: string | null;
  created_at: Date;
};
export type IpnLogRow = {
  attempt: number;
  rsp_code: string;
  message: string;
  at: Date;
};
export type RefundOutcomeSetting = "SUCCESS" | "REJECTED" | "LOST_RESPONSE";
export const REFUND_OUTCOMES: readonly RefundOutcomeSetting[] = [
  "SUCCESS",
  "REJECTED",
  "LOST_RESPONSE",
];
export interface GatewaySettings {
  refund_outcome: RefundOutcomeSetting;
  ipn_delay_sec: number;
}
export type CheckoutResult =
  { ok: true; txn: GatewayTxn } | { ok: false; code: string; message: string };
export type DecideResult =
  | { ok: true; txn: GatewayTxn; replayed: boolean }
  | { ok: false; code: "NOT_FOUND" | "EXPIRED"; message: string };

const TXN_COLUMNS = `txn_ref,payment_id,amount_vnd::text,paid_amount_vnd::text,order_info,create_date,expire_at,return_url,status,scenario,response_code,transaction_status,transaction_no::text,bank_code,pay_date,ipn_mode,ipn_due_at,ipn_attempts,ipn_last_rsp,ipn_last_at,ipn_delivered_at,created_at`;
/** Lease khi một worker đang gửi IPN: tránh hai nơi cùng gửi một lúc. */
const IPN_LEASE_SEC = 60;

/**
 * Sổ và logic của CỔNG GIẢ (ADR-0035): mô phỏng phía VNPay (trang thanh toán, IPN, querydr, refund) bằng chính
 * định dạng và chữ ký VNPay 2.1.0 để toàn bộ code phía merchant chạy giống thật. Không có kết quả ngẫu nhiên.
 */
@Injectable()
export class MockGatewayCore {
  /** Đồng hồ (test có thể thay). */
  now: () => Date = () => new Date();
  /** Ký/kiểm chữ ký dưới tư cách "VNPay giả" (cùng thuật toán và khóa với adapter phía merchant). */
  readonly signer: VnpayAdapter;
  constructor(
    private readonly repo: PaymentRepository,
    @Inject(ENV) private readonly env: Env,
  ) {
    this.signer = new VnpayAdapter({
      tmnCode: MOCK_GATEWAY_TMN_CODE,
      secret: env.MOCK_GATEWAY_HASH_SECRET,
      returnUrl: env.VNPAY_RETURN_URL,
    });
  }

  /** Lớp "mạng" thay cho fetch: đưa yêu cầu querydr/refund vào cổng giả trong cùng process. */
  readonly transport: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, string>;
    const response = await this.merchantApi(body);
    return new Response(JSON.stringify(response), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  // ---------- Trang thanh toán ----------

  /** Mở URL thanh toán đã ký: kiểm chữ ký, ghi giao dịch (idempotent theo vnp_TxnRef). */
  async openCheckout(query: unknown): Promise<CheckoutResult> {
    const p = this.signer.verifySigned(query);
    if (!p) return { ok: false, code: "97", message: "Chữ ký không hợp lệ" };
    const expireAt = parseGmt7(p.vnp_ExpireDate ?? "");
    if (
      p.vnp_TmnCode !== MOCK_GATEWAY_TMN_CODE ||
      p.vnp_Command !== "pay" ||
      p.vnp_CurrCode !== "VND" ||
      !/^[a-f\d]{32}$/i.test(p.vnp_TxnRef ?? "") ||
      !/^\d{1,12}$/.test(p.vnp_Amount ?? "") ||
      Number(p.vnp_Amount) % 100 !== 0 ||
      Number(p.vnp_Amount) <= 0 ||
      !/^\d{14}$/.test(p.vnp_CreateDate ?? "") ||
      !expireAt ||
      !/^https?:\/\//.test(p.vnp_ReturnUrl ?? "") ||
      p.vnp_ReturnUrl.length > 255 ||
      !p.vnp_OrderInfo ||
      p.vnp_OrderInfo.length > 255
    )
      return { ok: false, code: "03", message: "Tham số thanh toán không hợp lệ" };
    const ref = p.vnp_TxnRef.toLowerCase();
    const paymentId = `${ref.slice(0, 8)}-${ref.slice(8, 12)}-${ref.slice(12, 16)}-${ref.slice(16, 20)}-${ref.slice(20)}`;
    await this.repo.pool.query(
      `INSERT INTO mock_gateway_transactions(txn_ref,payment_id,amount_vnd,order_info,create_date,expire_at,return_url)
       VALUES($1,$2::uuid,$3,$4,$5,$6,$7) ON CONFLICT(txn_ref) DO NOTHING`,
      [
        ref,
        paymentId,
        Number(p.vnp_Amount) / 100,
        p.vnp_OrderInfo,
        p.vnp_CreateDate,
        expireAt,
        p.vnp_ReturnUrl,
      ],
    );
    const txn = await this.find(ref);
    return txn ? { ok: true, txn } : { ok: false, code: "99", message: "Lỗi không xác định" };
  }

  /**
   * Người dùng chọn kết cục. Chỉ giao dịch CREATED còn hạn mới đổi được; bấm lại trả về kết quả cũ (idempotent).
   * Việc gửi IPN do caller thực hiện sau khi transaction commit (xem MockGatewayService.deliver).
   */
  async decide(txnRef: string, name: ScenarioName): Promise<DecideResult> {
    const spec = SCENARIOS[name];
    const settings = await this.settings();
    return this.repo.db.transaction<DecideResult>(async (exec) => {
      const [txn] = await exec.query<GatewayTxn>(
        `SELECT ${TXN_COLUMNS} FROM mock_gateway_transactions WHERE txn_ref=$1 FOR UPDATE`,
        [txnRef],
      );
      if (!txn) return { ok: false, code: "NOT_FOUND", message: "Không có giao dịch" };
      if (txn.status !== "CREATED") return { ok: true, txn, replayed: true };
      if (txn.expire_at.getTime() <= this.now().getTime())
        return { ok: false, code: "EXPIRED", message: "Giao dịch đã hết hạn thanh toán (11)" };
      const paid = paidAmount(spec, Number(txn.amount_vnd));
      const charged = spec.status !== "FAILED";
      const delay = spec.ipn === "DELAYED" ? settings.ipn_delay_sec : 0;
      const [updated] = await exec.query<GatewayTxn>(
        `UPDATE mock_gateway_transactions SET status=$2::varchar,scenario=$3::varchar,response_code=$4::varchar,transaction_status=$5::varchar,
           transaction_no=CASE WHEN $6::boolean THEN nextval('mock_gateway_txn_no_seq') ELSE 0 END,
           paid_amount_vnd=CASE WHEN $6::boolean THEN $7::bigint ELSE NULL END,
           bank_code='NCB',pay_date=clock_timestamp(),ipn_mode=$8::varchar,
           ipn_due_at=CASE WHEN $8::varchar='NONE' THEN NULL ELSE clock_timestamp()+($9::int*interval '1 second') END,
           updated_at=now()
         WHERE txn_ref=$1 AND status='CREATED' RETURNING ${TXN_COLUMNS}`,
        [
          txnRef,
          spec.status,
          spec.name,
          spec.responseCode,
          spec.transactionStatus,
          charged,
          paid,
          spec.ipn,
          delay,
        ],
      );
      return { ok: true, txn: updated, replayed: false };
    });
  }

  /** Tham số trả về (IPN và return dùng chung bộ này) đã ký bằng khóa cổng giả. */
  callbackParams(txn: GatewayTxn): Record<string, string> {
    if (txn.status === "CREATED" || !txn.response_code || !txn.transaction_status)
      throw new Error("MOCK_GATEWAY_TXN_NOT_DECIDED");
    const charged = txn.paid_amount_vnd !== null;
    const params: Record<string, string> = {
      vnp_TmnCode: MOCK_GATEWAY_TMN_CODE,
      vnp_Amount: String(Number(charged ? txn.paid_amount_vnd : txn.amount_vnd) * 100),
      vnp_BankCode: txn.bank_code ?? "NCB",
      vnp_BankTranNo: `VNP${txn.transaction_no ?? "0"}`,
      vnp_CardType: "ATM",
      vnp_OrderInfo: txn.order_info,
      vnp_PayDate: gmt7(txn.pay_date ?? this.now()),
      vnp_ResponseCode: txn.response_code,
      vnp_TransactionNo: txn.transaction_no ?? "0",
      vnp_TransactionStatus: txn.transaction_status,
      vnp_TxnRef: txn.txn_ref,
    };
    return { ...params, vnp_SecureHash: this.signer.sign(params) };
  }

  /** URL chuyển trình duyệt khách về cửa hàng (vnp_ReturnUrl + tham số đã ký). */
  returnUrl(txn: GatewayTxn): string {
    const params = this.callbackParams(txn);
    const url = new URL(txn.return_url);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    return url.toString();
  }

  // ---------- IPN ----------

  /**
   * Chiếm quyền gửi IPN đang tới hạn (lease), trả null nếu không có/đã bị nơi khác chiếm.
   * `txnRef` bỏ trống: lấy một dòng bất kỳ đang tới hạn (worker).
   */
  async claimIpn(txnRef?: string): Promise<GatewayTxn | null> {
    const rows = await this.repo.pool.query<GatewayTxn>(
      `UPDATE mock_gateway_transactions SET ipn_due_at=clock_timestamp()+($2::int*interval '1 second')
       WHERE txn_ref=(
         SELECT txn_ref FROM mock_gateway_transactions
         WHERE ($1::text IS NULL OR txn_ref=$1) AND ipn_mode<>'NONE' AND ipn_delivered_at IS NULL
           AND ipn_due_at IS NOT NULL AND ipn_due_at<=clock_timestamp() AND status<>'CREATED'
         ORDER BY ipn_due_at LIMIT 1 FOR UPDATE SKIP LOCKED)
       RETURNING ${TXN_COLUMNS}`,
      [txnRef ?? null, IPN_LEASE_SEC],
    );
    return rows.rows[0] ?? null;
  }

  /** Ghi kết quả một lần gửi IPN và lên lịch retry kiểu VNPay (RspCode khác 00/02 hoặc lỗi → gửi lại). */
  async recordIpn(
    txn: GatewayTxn,
    results: { rspCode: string; message: string }[],
  ): Promise<GatewayTxn> {
    return this.repo.db.transaction(async (exec) => {
      let attempts = txn.ipn_attempts;
      for (const r of results) {
        attempts += 1;
        await exec.query(
          "INSERT INTO mock_gateway_ipn_log(id,txn_ref,attempt,rsp_code,message) VALUES($1::uuid,$2,$3,$4,$5) RETURNING id",
          [uuidv7(), txn.txn_ref, attempts, r.rspCode, r.message.slice(0, 200)],
        );
      }
      const last = results[results.length - 1];
      const done = last.rspCode === "00" || last.rspCode === "02";
      const exhausted = !done && attempts >= this.env.MOCK_GATEWAY_IPN_MAX_ATTEMPTS;
      const [row] = await exec.query<GatewayTxn>(
        `UPDATE mock_gateway_transactions SET ipn_attempts=$2,ipn_last_rsp=$3,ipn_last_at=clock_timestamp(),
           ipn_delivered_at=CASE WHEN $4::boolean THEN clock_timestamp() ELSE NULL END,
           ipn_due_at=CASE WHEN $4::boolean OR $5::boolean THEN NULL ELSE clock_timestamp()+($6::int*interval '1 second') END,
           updated_at=now()
         WHERE txn_ref=$1 RETURNING ${TXN_COLUMNS}`,
        [txn.txn_ref, attempts, last.rspCode, done, exhausted, this.env.MOCK_GATEWAY_IPN_RETRY_SEC],
      );
      return row;
    });
  }

  /** Yêu cầu gửi lại IPN ngay (demo: callback đến trễ/lặp). Chỉ khi giao dịch đã có kết cục. */
  async requestRedelivery(txnRef: string): Promise<GatewayTxn | null> {
    const rows = await this.repo.pool.query<GatewayTxn>(
      `UPDATE mock_gateway_transactions SET ipn_mode=CASE WHEN ipn_mode='NONE' THEN 'IMMEDIATE' ELSE ipn_mode END,
         ipn_delivered_at=NULL,ipn_due_at=clock_timestamp(),updated_at=now()
       WHERE txn_ref=$1 AND status<>'CREATED' RETURNING ${TXN_COLUMNS}`,
      [txnRef],
    );
    return rows.rows[0] ?? null;
  }

  // ---------- API merchant (querydr / refund) ----------

  /** Nhận một yêu cầu JSON như `merchant_webapi/api/transaction` và trả phản hồi đã ký. */
  async merchantApi(body: Record<string, string>): Promise<Record<string, string>> {
    const command = body.vnp_Command;
    const isRefund = command === "refund";
    const requestFields = isRefund ? REFUND_REQUEST_FIELDS : QUERY_REQUEST_FIELDS;
    const respond = (extra: Record<string, string>): Record<string, string> => {
      const fields = {
        vnp_ResponseId: randomUUID().replace(/-/g, ""),
        vnp_Command: command ?? "",
        vnp_TmnCode: MOCK_GATEWAY_TMN_CODE,
        vnp_TxnRef: body.vnp_TxnRef ?? "",
        vnp_Amount: "0",
        vnp_OrderInfo: body.vnp_OrderInfo ?? "",
        vnp_ResponseCode: "99",
        vnp_Message: "Error",
        vnp_BankCode: "",
        vnp_PayDate: "",
        vnp_TransactionNo: "0",
        vnp_TransactionType: "",
        vnp_TransactionStatus: "",
        ...extra,
      };
      return {
        ...fields,
        vnp_SecureHash: pipeSignature(
          this.env.MOCK_GATEWAY_HASH_SECRET,
          fields,
          isRefund ? REFUND_RESPONSE_FIELDS : QUERY_RESPONSE_FIELDS,
        ),
      };
    };
    const error = (code: string, message: string) =>
      respond({ vnp_ResponseCode: code, vnp_Message: message });

    if (command !== "querydr" && command !== "refund") return error("03", "Sai định dạng");
    if (body.vnp_TmnCode !== MOCK_GATEWAY_TMN_CODE) return error("02", "TmnCode không hợp lệ");
    const hash = body.vnp_SecureHash ?? "";
    const expected = pipeSignature(this.env.MOCK_GATEWAY_HASH_SECRET, body, requestFields);
    if (
      !/^[a-f\d]{128}$/i.test(hash) ||
      !timingSafeEqual(Buffer.from(hash, "hex"), Buffer.from(expected, "hex"))
    )
      return error("97", "Chữ ký không hợp lệ");

    const ref = (body.vnp_TxnRef ?? "").toLowerCase();
    const txn = await this.find(ref);
    // VNPay yêu cầu vnp_TransactionDate trùng vnp_CreateDate của lệnh thanh toán.
    if (!txn || txn.create_date !== body.vnp_TransactionDate)
      return error("91", "Không tìm thấy giao dịch");

    if (command === "querydr") return respond(this.queryView(txn));
    return this.refundCommand(txn, body, respond, error);
  }

  private queryView(txn: GatewayTxn): Record<string, string> {
    const base = {
      vnp_ResponseCode: "00",
      vnp_Message: "QueryDR Success",
      vnp_TransactionType: "01",
      vnp_OrderInfo: txn.order_info,
    };
    if (txn.status === "CREATED")
      return {
        ...base,
        vnp_Amount: String(Number(txn.amount_vnd) * 100),
        vnp_TransactionStatus: "01",
      };
    const common = {
      ...base,
      vnp_BankCode: txn.bank_code ?? "",
      vnp_PayDate: txn.pay_date ? gmt7(txn.pay_date) : "",
      vnp_TransactionNo: txn.transaction_no ?? "0",
    };
    if (txn.status === "FAILED")
      return {
        ...common,
        vnp_Amount: String(Number(txn.amount_vnd) * 100),
        vnp_TransactionStatus: "02",
      };
    return {
      ...common,
      vnp_Amount: String(Number(txn.paid_amount_vnd ?? txn.amount_vnd) * 100),
      vnp_TransactionStatus: txn.status === "REVERSED" ? "04" : "00",
    };
  }

  private async refundCommand(
    txn: GatewayTxn,
    body: Record<string, string>,
    respond: (extra: Record<string, string>) => Record<string, string>,
    error: (code: string, message: string) => Record<string, string>,
  ): Promise<Record<string, string>> {
    const requestId = body.vnp_RequestId ?? "";
    if (!/^[A-Za-z0-9]{1,32}$/.test(requestId)) return error("03", "Sai định dạng");
    if (body.vnp_TransactionType !== "02" && body.vnp_TransactionType !== "03")
      return error("03", "Sai định dạng");
    if (txn.status !== "PAID" || !txn.paid_amount_vnd)
      return error("95", "Giao dịch gốc không thành công");
    if (body.vnp_TransactionNo && body.vnp_TransactionNo !== txn.transaction_no)
      return error("91", "Không tìm thấy giao dịch");
    const paid = Number(txn.paid_amount_vnd) * 100;
    const amount = Number(body.vnp_Amount);
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > paid)
      return error("93", "Số tiền hoàn không hợp lệ");
    // Hoàn toàn phần (02) phải đúng bằng số đã thu.
    if (body.vnp_TransactionType === "02" && amount !== paid)
      return error("93", "Số tiền hoàn không hợp lệ");
    const view = (refundTxnNo: string) =>
      respond({
        vnp_ResponseCode: "00",
        vnp_Message: "Refund Success",
        vnp_Amount: String(amount),
        vnp_BankCode: txn.bank_code ?? "",
        vnp_PayDate: txn.pay_date ? gmt7(txn.pay_date) : "",
        vnp_TransactionNo: refundTxnNo,
        vnp_TransactionType: body.vnp_TransactionType,
        vnp_TransactionStatus: "00",
      });

    const existing = await this.repo.pool.query<GatewayRefund>(
      "SELECT request_id,txn_ref,amount_vnd::text,refund_txn_no::text,created_at FROM mock_gateway_refunds WHERE txn_ref=$1",
      [txn.txn_ref],
    );
    const done = existing.rows[0];
    if (done) {
      // Cùng RequestId + cùng số tiền: phát lại kết quả đã có (cổng thật có thể trả 94; mô phỏng an toàn hơn).
      if (done.request_id === requestId && Number(done.amount_vnd) * 100 === amount)
        return view(done.refund_txn_no ?? "0");
      return error("02", "Đã hoàn tiền cho giao dịch này");
    }
    const { refund_outcome: outcome } = await this.settings();
    if (outcome === "REJECTED") return error("99", "Cổng từ chối hoàn tiền (mô phỏng)");
    const rows = await this.repo.pool.query<{ refund_txn_no: string }>(
      `INSERT INTO mock_gateway_refunds(request_id,txn_ref,amount_vnd,refund_txn_no)
       VALUES($1,$2,$3,nextval('mock_gateway_txn_no_seq')) ON CONFLICT DO NOTHING RETURNING refund_txn_no::text`,
      [requestId, txn.txn_ref, amount / 100],
    );
    if (!rows.rows[0]) return error("02", "Đã hoàn tiền cho giao dịch này");
    // Cổng đã hoàn tiền nhưng phản hồi bị mất: phía merchant phải tự đối soát.
    if (outcome === "LOST_RESPONSE") throw new Error("MOCK_GATEWAY_RESPONSE_LOST");
    return view(rows.rows[0].refund_txn_no);
  }

  /** Cổng giả: hỏi sổ hoàn tiền theo vnp_RequestId (VNPay thật không có thao tác này). */
  async reconcileRefund(input: RefundInput): Promise<RefundResult> {
    const { rows } = await this.repo.pool.query<GatewayRefund>(
      "SELECT request_id,txn_ref,amount_vnd::text,refund_txn_no::text,created_at FROM mock_gateway_refunds WHERE request_id=$1 AND txn_ref=$2 AND amount_vnd=$3",
      [input.refundId.replace(/-/g, ""), input.paymentId.replace(/-/g, ""), input.amountVnd],
    );
    return rows[0]
      ? { status: "SUCCEEDED", providerRefundId: rows[0].refund_txn_no ?? "0" }
      : { status: "UNKNOWN", code: "MOCK_GATEWAY_NO_REFUND_RECORD" };
  }

  // ---------- Đọc / cấu hình ----------

  async find(txnRef: string): Promise<GatewayTxn | null> {
    const { rows } = await this.repo.pool.query<GatewayTxn>(
      `SELECT ${TXN_COLUMNS} FROM mock_gateway_transactions WHERE txn_ref=$1`,
      [txnRef],
    );
    return rows[0] ?? null;
  }
  async findByPayment(paymentId: string): Promise<GatewayTxn | null> {
    const { rows } = await this.repo.pool.query<GatewayTxn>(
      `SELECT ${TXN_COLUMNS} FROM mock_gateway_transactions WHERE payment_id=$1::uuid`,
      [paymentId],
    );
    return rows[0] ?? null;
  }
  async ipnLog(txnRef: string): Promise<IpnLogRow[]> {
    const { rows } = await this.repo.pool.query<IpnLogRow>(
      "SELECT attempt,rsp_code,message,at FROM mock_gateway_ipn_log WHERE txn_ref=$1 ORDER BY at,attempt",
      [txnRef],
    );
    return rows;
  }
  async refunds(txnRef: string): Promise<GatewayRefund[]> {
    const { rows } = await this.repo.pool.query<GatewayRefund>(
      "SELECT request_id,txn_ref,amount_vnd::text,refund_txn_no::text,created_at FROM mock_gateway_refunds WHERE txn_ref=$1",
      [txnRef],
    );
    return rows;
  }

  async settings(): Promise<GatewaySettings> {
    const { rows } = await this.repo.pool.query<{ key: string; value: string }>(
      "SELECT key,value FROM mock_gateway_settings",
    );
    const map = new Map(rows.map((r) => [r.key, r.value]));
    const outcome = map.get("refund_outcome");
    const defaultOutcome: RefundOutcomeSetting =
      this.env.MOCK_REFUND_OUTCOME === "FAILURE"
        ? "REJECTED"
        : this.env.MOCK_REFUND_OUTCOME === "LOST_RESPONSE"
          ? "LOST_RESPONSE"
          : "SUCCESS";
    return {
      refund_outcome: REFUND_OUTCOMES.includes(outcome as RefundOutcomeSetting)
        ? (outcome as RefundOutcomeSetting)
        : defaultOutcome,
      ipn_delay_sec: Number(map.get("ipn_delay_sec")) || this.env.MOCK_GATEWAY_IPN_DELAY_SEC,
    };
  }
  async updateSettings(patch: Partial<GatewaySettings>): Promise<GatewaySettings> {
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue;
      await this.repo.pool.query(
        `INSERT INTO mock_gateway_settings(key,value) VALUES($1,$2)
         ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_at=now()`,
        [key, String(value)],
      );
    }
    return this.settings();
  }

  /**
   * Báo cáo đối soát của cổng cho một khoảng thời gian (giống file đối soát merchant nhận từ cổng thật).
   * Phí = làm tròn(tổng thu × MOCK_GATEWAY_FEE_BPS / 10000). Hoàn tiền không làm giảm phí đã tính (chính sách mô phỏng).
   */
  async settlementReport(from: Date, to: Date): Promise<SettlementReport> {
    const paid = await this.repo.pool.query<{
      txn_ref: string;
      payment_id: string;
      paid_amount_vnd: string;
      transaction_no: string;
      pay_date: Date;
    }>(
      `SELECT txn_ref,payment_id,paid_amount_vnd::text,transaction_no::text,pay_date
       FROM mock_gateway_transactions WHERE status='PAID' AND pay_date>=$1 AND pay_date<$2 ORDER BY pay_date,txn_ref`,
      [from, to],
    );
    const refunded = await this.repo.pool.query<{
      payment_id: string;
      amount_vnd: string;
      refund_txn_no: string;
      created_at: Date;
    }>(
      `SELECT t.payment_id,r.amount_vnd::text,r.refund_txn_no::text,r.created_at
       FROM mock_gateway_refunds r JOIN mock_gateway_transactions t ON t.txn_ref=r.txn_ref
       WHERE r.created_at>=$1 AND r.created_at<$2 ORDER BY r.created_at`,
      [from, to],
    );
    const gross = paid.rows.reduce((sum, r) => sum + BigInt(r.paid_amount_vnd), 0n);
    const refunds = refunded.rows.reduce((sum, r) => sum + BigInt(r.amount_vnd), 0n);
    const fee = (gross * BigInt(this.env.MOCK_GATEWAY_FEE_BPS) + 5000n) / 10000n;
    return {
      period_start: from.toISOString(),
      period_end: to.toISOString(),
      fee_bps: this.env.MOCK_GATEWAY_FEE_BPS,
      payment_count: paid.rows.length,
      refund_count: refunded.rows.length,
      gross_vnd: gross.toString(),
      refunded_vnd: refunds.toString(),
      fee_vnd: fee.toString(),
      net_vnd: (gross - refunds - fee).toString(),
      payments: paid.rows.map((r) => ({
        payment_id: r.payment_id,
        transaction_no: r.transaction_no,
        amount_vnd: r.paid_amount_vnd,
        paid_at: r.pay_date.toISOString(),
      })),
      refunds: refunded.rows.map((r) => ({
        payment_id: r.payment_id,
        refund_transaction_no: r.refund_txn_no,
        amount_vnd: r.amount_vnd,
        refunded_at: r.created_at.toISOString(),
      })),
    };
  }

  spec(name: ScenarioName): ScenarioSpec {
    return SCENARIOS[name];
  }
}

export interface SettlementReport {
  period_start: string;
  period_end: string;
  fee_bps: number;
  payment_count: number;
  refund_count: number;
  gross_vnd: string;
  refunded_vnd: string;
  fee_vnd: string;
  net_vnd: string;
  payments: { payment_id: string; transaction_no: string; amount_vnd: string; paid_at: string }[];
  refunds: {
    payment_id: string;
    refund_transaction_no: string;
    amount_vnd: string;
    refunded_at: string;
  }[];
}
