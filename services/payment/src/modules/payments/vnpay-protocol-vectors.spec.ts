import {
  canonicalQuery,
  pipeSignature,
  QUERY_REQUEST_FIELDS,
  QUERY_RESPONSE_FIELDS,
  REFUND_REQUEST_FIELDS,
  REFUND_RESPONSE_FIELDS,
  VnpayAdapter,
} from "./vnpay-adapter";

/**
 * Test vector VNPay 2.1.0. Chuỗi băm viết tay theo tài liệu sandbox.vnpayment.vn/apis/docs (đọc 2026-12-11):
 * tham số sắp xếp a-z, tên và giá trị URL-encode (khoảng trắng = "+"), HMAC-SHA512 bằng vnp_HashSecret.
 * Digest tính ĐỘC LẬP bằng `openssl dgst -sha512 -hmac` trên đúng chuỗi literal — không dùng code của repo.
 * Đây KHÔNG phải vector do VNPay công bố (tài liệu không cung cấp); vector VNPay thật cần credential sandbox.
 */
const SECRET = "TESTSECRET0001";
const PAY_SIGN_DATA =
  "vnp_Amount=1000000&vnp_Command=pay&vnp_CreateDate=20260101103111&vnp_CurrCode=VND&vnp_ExpireDate=20260101105611&vnp_IpAddr=127.0.0.1&vnp_Locale=vn&vnp_OrderInfo=Thanh+toan+don+hang+123&vnp_OrderType=other&vnp_ReturnUrl=https%3A%2F%2Fdomain.vn%2Fvnpay_return&vnp_TmnCode=2QXUI4J4&vnp_TxnRef=123&vnp_Version=2.1.0";
const PAY_HASH =
  "6cce8e54540cc72dfa4a02ac1273b950e665655f685809576586e8d3a6fb3a844baca647db85976801f6ff998abe0168fa93b0b17cf9b36d8a72406678ceadcc";
const QUERY_REQUEST_DATA =
  "REQ0001|2.1.0|querydr|2QXUI4J4|123|20260101103111|20260101103500|127.0.0.1|Query 123";
const QUERY_REQUEST_HASH =
  "57550b61a0462856cfea9cb34faab9d3d6052ae23d71d61b73ac02b642db8b447982a8a0fcf0cc0adfed548a817642a26b827a290ad50c363eb4e21d59fd5dfd";
const QUERY_RESPONSE_DATA =
  "RESP0001|querydr|00|QueryDR Success|2QXUI4J4|123|1000000|NCB|20260101103300|14000001|01|00|Thanh toan don hang 123||";
const QUERY_RESPONSE_HASH =
  "1dd6a94dd0144ec6c0f2ed176e26f755cf8df05d221175ff55b0f0d61fdfbd02cdfd6ef170909fde46557c43c197a50c54207fbec512b7a40a341bd4a52e4eb7";

const params = {
  vnp_Version: "2.1.0",
  vnp_Command: "pay",
  vnp_TmnCode: "2QXUI4J4",
  vnp_Amount: "1000000",
  vnp_CurrCode: "VND",
  vnp_TxnRef: "123",
  vnp_OrderInfo: "Thanh toan don hang 123",
  vnp_OrderType: "other",
  vnp_Locale: "vn",
  vnp_ReturnUrl: "https://domain.vn/vnpay_return",
  vnp_IpAddr: "127.0.0.1",
  vnp_CreateDate: "20260101103111",
  vnp_ExpireDate: "20260101105611",
};

describe("VNPay 2.1.0 protocol vectors", () => {
  const adapter = new VnpayAdapter({
    tmnCode: "2QXUI4J4",
    secret: SECRET,
    returnUrl: "https://domain.vn/vnpay_return",
  });
  it("builds the documented sign string and HMAC-SHA512 for a payment URL", () => {
    expect(canonicalQuery(params)).toBe(PAY_SIGN_DATA);
    expect(adapter.sign(params)).toBe(PAY_HASH);
  });
  it("verifySigned accepts the signed set and rejects any tampering", () => {
    const signed = { ...params, vnp_SecureHash: PAY_HASH };
    expect(adapter.verifySigned(signed)).toEqual(params);
    expect(adapter.verifySigned({ ...signed, vnp_Amount: "1000001" })).toBeNull();
    expect(
      adapter.verifySigned({ ...signed, vnp_SecureHash: PAY_HASH.replace(/^6/, "7") }),
    ).toBeNull();
    expect(adapter.verifySigned(params)).toBeNull();
  });
  it("ignores non-vnp_ query parameters (a proxy or the browser may add them)", () => {
    expect(
      adapter.verifySigned({ ...params, vnp_SecureHash: PAY_HASH, utm_source: "x", _t: "1" }),
    ).toEqual(params);
  });
  it("signs querydr request and response with the pipe order from the documentation", () => {
    expect(QUERY_REQUEST_FIELDS.join("|")).toBe(
      "vnp_RequestId|vnp_Version|vnp_Command|vnp_TmnCode|vnp_TxnRef|vnp_TransactionDate|vnp_CreateDate|vnp_IpAddr|vnp_OrderInfo",
    );
    expect(QUERY_RESPONSE_FIELDS.join("|")).toBe(
      "vnp_ResponseId|vnp_Command|vnp_ResponseCode|vnp_Message|vnp_TmnCode|vnp_TxnRef|vnp_Amount|vnp_BankCode|vnp_PayDate|vnp_TransactionNo|vnp_TransactionType|vnp_TransactionStatus|vnp_OrderInfo|vnp_PromotionCode|vnp_PromotionAmount",
    );
    const request = {
      vnp_RequestId: "REQ0001",
      vnp_Version: "2.1.0",
      vnp_Command: "querydr",
      vnp_TmnCode: "2QXUI4J4",
      vnp_TxnRef: "123",
      vnp_TransactionDate: "20260101103111",
      vnp_CreateDate: "20260101103500",
      vnp_IpAddr: "127.0.0.1",
      vnp_OrderInfo: "Query 123",
    };
    expect(QUERY_REQUEST_FIELDS.map((k) => request[k]).join("|")).toBe(QUERY_REQUEST_DATA);
    expect(pipeSignature(SECRET, request, QUERY_REQUEST_FIELDS)).toBe(QUERY_REQUEST_HASH);
    const response = {
      vnp_ResponseId: "RESP0001",
      vnp_Command: "querydr",
      vnp_ResponseCode: "00",
      vnp_Message: "QueryDR Success",
      vnp_TmnCode: "2QXUI4J4",
      vnp_TxnRef: "123",
      vnp_Amount: "1000000",
      vnp_BankCode: "NCB",
      vnp_PayDate: "20260101103300",
      vnp_TransactionNo: "14000001",
      vnp_TransactionType: "01",
      vnp_TransactionStatus: "00",
      vnp_OrderInfo: "Thanh toan don hang 123",
    };
    // Trường tùy chọn vắng mặt (PromotionCode/Amount) vẫn giữ chỗ bằng chuỗi rỗng.
    expect(pipeSignature(SECRET, response, QUERY_RESPONSE_FIELDS)).toBe(QUERY_RESPONSE_HASH);
    expect(
      QUERY_RESPONSE_FIELDS.map((k) => (response as Record<string, string>)[k] ?? "").join("|"),
    ).toBe(QUERY_RESPONSE_DATA);
  });
  it("uses the refund pipe orders from the documentation", () => {
    expect(REFUND_REQUEST_FIELDS.join("|")).toBe(
      "vnp_RequestId|vnp_Version|vnp_Command|vnp_TmnCode|vnp_TransactionType|vnp_TxnRef|vnp_Amount|vnp_TransactionNo|vnp_TransactionDate|vnp_CreateBy|vnp_CreateDate|vnp_IpAddr|vnp_OrderInfo",
    );
    expect(REFUND_RESPONSE_FIELDS.join("|")).toBe(
      "vnp_ResponseId|vnp_Command|vnp_ResponseCode|vnp_Message|vnp_TmnCode|vnp_TxnRef|vnp_Amount|vnp_BankCode|vnp_PayDate|vnp_TransactionNo|vnp_TransactionType|vnp_TransactionStatus|vnp_OrderInfo",
    );
  });
});
