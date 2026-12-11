import { describe, expect, it } from "vitest";
import { mockGatewayUrl } from "./orders";

describe("mockGatewayUrl (ADR-0035)", () => {
  it("chuyển tới trang thanh toán của cổng giả", () => {
    const url =
      "http://localhost:8000/api/payment/v1/mock-gateway/paymentv2/vpcpay.html?vnp_TxnRef=abc";
    expect(mockGatewayUrl(url)).toBe(url);
  });

  it("MockAdapter cũ (mock.invalid) và đường dẫn lạ thì không chuyển trang", () => {
    expect(mockGatewayUrl("https://mock.invalid/payments/abc")).toBeNull();
    expect(mockGatewayUrl("https://evil.example/paymentv2/vpcpay.html")).toBeNull();
  });

  it("từ chối giao thức lạ và thông tin đăng nhập nhúng trong URL", () => {
    expect(mockGatewayUrl("javascript:alert(1)//v1/mock-gateway/paymentv2/vpcpay.html")).toBeNull();
    expect(
      mockGatewayUrl("http://u:p@localhost:8000/api/payment/v1/mock-gateway/paymentv2/vpcpay.html"),
    ).toBeNull();
  });
});
