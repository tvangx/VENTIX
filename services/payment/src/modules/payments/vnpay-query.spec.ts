import { createHmac } from "node:crypto";
import { VnpayAdapter } from "./vnpay-adapter";
import { MockAdapter } from "./mock-adapter";

const PAYMENT = "22222222-2222-4222-8222-222222222222";
const REF = PAYMENT.replace(/-/g, "");
const digest = (value: string) => createHmac("sha512", "test-secret").update(value).digest("hex");
const ORDER = [
  "vnp_ResponseId",
  "vnp_Command",
  "vnp_ResponseCode",
  "vnp_Message",
  "vnp_TmnCode",
  "vnp_TxnRef",
  "vnp_Amount",
  "vnp_BankCode",
  "vnp_PayDate",
  "vnp_TransactionNo",
  "vnp_TransactionType",
  "vnp_TransactionStatus",
  "vnp_OrderInfo",
  "vnp_PromotionCode",
  "vnp_PromotionAmount",
];
function response(overrides: Record<string, string> = {}, sign = true) {
  const p: Record<string, string> = {
    vnp_ResponseId: "resp1",
    vnp_Command: "querydr",
    vnp_ResponseCode: "00",
    vnp_Message: "QueryDR Success",
    vnp_TmnCode: "TESTCODE",
    vnp_TxnRef: REF,
    vnp_Amount: "10000000",
    vnp_BankCode: "NCB",
    vnp_PayDate: "20261211100000",
    vnp_TransactionNo: "14000001",
    vnp_TransactionType: "01",
    vnp_TransactionStatus: "00",
    vnp_OrderInfo: `Query ${REF}`,
    ...overrides,
  };
  // Fixture theo thứ tự tài liệu, độc lập với hằng số trong adapter.
  p.vnp_SecureHash = sign ? digest(ORDER.map((k) => p[k] ?? "").join("|")) : "0".repeat(128);
  return p;
}
const config = {
  tmnCode: "TESTCODE",
  secret: "test-secret",
  returnUrl: "https://example.test/return",
  refundUrl: "https://sandbox.vnpayment.vn/merchant_webapi/api/transaction",
  refundEnabled: false,
  queryEnabled: true,
  refundTimeoutMs: 100,
};
const input = { paymentId: PAYMENT, amountVnd: 100000, transactionDate: "20261211095500" };
const adapter = (body: unknown, opts: Partial<typeof config> = {}, status = 200) => {
  const transport = jest.fn(async () => new Response(JSON.stringify(body), { status }));
  return {
    transport,
    adapter: new VnpayAdapter(
      { ...config, ...opts },
      () => new Date("2026-12-11T03:00:00Z"),
      transport as never,
    ),
  };
};

describe("VNPay querydr payment query", () => {
  it("sends an ordered pipe HMAC with TransactionNo excluded and the original CreateDate", async () => {
    const { adapter: a, transport } = adapter(response());
    await a.queryPayment(input);
    const [url, init] = transport.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(config.refundUrl);
    const body = JSON.parse(init.body as string) as Record<string, string>;
    expect(body).toMatchObject({
      vnp_Command: "querydr",
      vnp_TxnRef: REF,
      vnp_TransactionDate: "20261211095500",
      vnp_CreateDate: "20261211100000",
    });
    expect(body).not.toHaveProperty("vnp_TransactionNo");
    expect(body.vnp_RequestId).toMatch(/^[a-f0-9]{32}$/);
    const data = [
      "vnp_RequestId",
      "vnp_Version",
      "vnp_Command",
      "vnp_TmnCode",
      "vnp_TxnRef",
      "vnp_TransactionDate",
      "vnp_CreateDate",
      "vnp_IpAddr",
      "vnp_OrderInfo",
    ]
      .map((k) => body[k])
      .join("|");
    expect(body.vnp_SecureHash).toBe(digest(data));
  });
  it("maps a signed successful payment to PAID with amount divided by 100", async () => {
    expect(await adapter(response()).adapter.queryPayment(input)).toMatchObject({
      status: "PAID",
      amountVnd: 100000,
      providerTxnId: "14000001",
    });
  });
  it("maps status 02 to FAILED, 01 to PENDING, 91 to NOT_FOUND, 04/07 to ATTENTION", async () => {
    const q = (o: Record<string, string>) => adapter(response(o)).adapter.queryPayment(input);
    expect(await q({ vnp_TransactionStatus: "02", vnp_TransactionNo: "0" })).toMatchObject({
      status: "FAILED",
      providerTxnId: "0",
    });
    expect(await q({ vnp_TransactionStatus: "01" })).toEqual({ status: "PENDING" });
    expect(await q({ vnp_ResponseCode: "91" })).toEqual({ status: "NOT_FOUND" });
    expect(await q({ vnp_TransactionStatus: "04" })).toEqual({
      status: "ATTENTION",
      code: "VNPAY_04",
    });
    expect(await q({ vnp_TransactionStatus: "07" })).toEqual({
      status: "ATTENTION",
      code: "VNPAY_07",
    });
  });
  it.each([
    ["bad signature", response({}, false), {}],
    ["wrong merchant", response({ vnp_TmnCode: "OTHER123" }), {}],
    ["wrong TxnRef", response({ vnp_TxnRef: "f".repeat(32) }), {}],
    ["duplicate-request code 94", response({ vnp_ResponseCode: "94" }), {}],
    ["refund record instead of payment", response({ vnp_TransactionType: "02" }), {}],
    ["amount not x100", response({ vnp_Amount: "10000050" }), {}],
    ["success without transaction no", response({ vnp_TransactionNo: "0" }), {}],
    ["refund-processing status 05", response({ vnp_TransactionStatus: "05" }), {}],
    ["query disabled", response(), { queryEnabled: false }],
    ["wrong endpoint", response(), { refundUrl: "https://evil.example/api" }],
  ])("never trusts %s: UNKNOWN", async (_name, body, opts) => {
    const result = await adapter(body, opts as never).adapter.queryPayment(input);
    expect(result.status).toBe("UNKNOWN");
  });
  it("returns UNKNOWN on HTTP error, timeout/throw and bad date without throwing", async () => {
    expect((await adapter(response(), {}, 500).adapter.queryPayment(input)).status).toBe("UNKNOWN");
    const throwing = new VnpayAdapter(config, undefined, (async () => {
      throw new Error("boom");
    }) as never);
    expect((await throwing.queryPayment(input)).status).toBe("UNKNOWN");
    expect(
      (await adapter(response()).adapter.queryPayment({ ...input, transactionDate: "bad" })).status,
    ).toBe("UNKNOWN");
  });
});

describe("MockAdapter.queryPayment", () => {
  const mock = new MockAdapter({
    minDelayMs: 0,
    maxDelayMs: 0,
    successRate: 1,
    outcome: "SUCCESS",
    duplicate: false,
  });
  const data = (dueAt: Date, succeeded: boolean) => ({
    dueAt: dueAt.toISOString(),
    duplicate: false,
    notification: {
      paymentId: PAYMENT,
      amountVnd: 100000,
      providerTxnId: "mock-1",
      succeeded,
      paidAt: dueAt.toISOString(),
      reason: succeeded ? "00" : "MOCK_FAILED",
    },
  });
  it("reports the predetermined result once due, PENDING before", async () => {
    const past = new Date(Date.now() - 1000);
    expect(await mock.queryPayment({ ...input, mockData: data(past, true) })).toMatchObject({
      status: "PAID",
      amountVnd: 100000,
    });
    expect(await mock.queryPayment({ ...input, mockData: data(past, false) })).toMatchObject({
      status: "FAILED",
    });
    expect(
      await mock.queryPayment({ ...input, mockData: data(new Date(Date.now() + 60000), true) }),
    ).toEqual({ status: "PENDING" });
  });
  it("is UNKNOWN for missing data or another payment's data", async () => {
    expect((await mock.queryPayment(input)).status).toBe("UNKNOWN");
    expect(
      (
        await mock.queryPayment({
          ...input,
          paymentId: "33333333-3333-4333-8333-333333333333",
          mockData: data(new Date(Date.now() - 1000), true),
        })
      ).status,
    ).toBe("UNKNOWN");
  });
});
