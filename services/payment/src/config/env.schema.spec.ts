import { loadEnv } from "@ticketing/common";
import { envSchema } from "./env.schema";

const base = {
  DATABASE_URL: "postgresql://svc_user:svc_dev@localhost:5432/svc_db",
  AUTH_ISSUER: "https://identity.test",
  AUTH_AUDIENCE: "ticketing-api",
  AUTH_JWKS_URI: "http://localhost:3001/.well-known/jwks.json",
  PORT: "3099",
};

describe("envSchema", () => {
  it("accepts a valid configuration and applies defaults", () => {
    const env = loadEnv(envSchema, base);
    expect(env.PORT).toBe(3099);
    expect(env.NODE_ENV).toBe("development");
    expect(env.LOG_LEVEL).toBe("info");
    expect(env.OTEL_EXPORTER_OTLP_ENDPOINT).toBeUndefined();
  });

  it("fails fast when DATABASE_URL is missing", () => {
    expect(() => loadEnv(envSchema, { ...base, DATABASE_URL: undefined })).toThrow(/DATABASE_URL/);
  });

  it("requires JWKS or a public key", () => {
    expect(() => loadEnv(envSchema, { ...base, AUTH_JWKS_URI: undefined })).toThrow(
      /AUTH_JWKS_URI/,
    );
  });

  it("rejects AUTH_PUBLIC_KEY_PEM in production", () => {
    expect(() =>
      loadEnv(envSchema, {
        ...base,
        NODE_ENV: "production",
        AUTH_PUBLIC_KEY_PEM: "pem",
        AUTH_JWKS_URI: undefined,
      }),
    ).toThrow(/AUTH_PUBLIC_KEY_PEM/);
  });
});

describe("payment configuration", () => {
  it("keeps refund disabled and validates its endpoint independently of the payment URL", () => {
    const env = envSchema.parse({
      ...base,
      VNPAY_PAYMENT_URL: "https://sandbox.vnpaytest.vn/paymentv2/vpcpay.html",
    });
    expect(env.VNPAY_REFUND_ENABLED).toBe(false);
    expect(env.VNPAY_REFUND_URL).toBe(
      "https://sandbox.vnpayment.vn/merchant_webapi/api/transaction",
    );
    for (const url of [
      "http://sandbox.vnpayment.vn/merchant_webapi/api/transaction",
      "https://sandbox.vnpaytest.vn/merchant_webapi/api/transaction",
      "https://evil.test/refund",
    ])
      expect(envSchema.safeParse({ ...base, VNPAY_REFUND_URL: url }).success).toBe(false);
    expect(envSchema.safeParse({ ...base, VNPAY_REFUND_ENABLED: "true" }).success).toBe(false);
    expect(envSchema.safeParse({ ...base, REFUND_LEASE_MS: 1000 }).success).toBe(false);
    expect(envSchema.safeParse({ ...base, REFUND_RATE_PER_SEC: 0 }).success).toBe(false);
  });
  it.each([
    "http://sandbox.vnpaytest.vn/paymentv2/vpcpay.html",
    "https://evil.test/paymentv2/vpcpay.html",
    "https://pay.vnpay.vn/paymentv2/vpcpay.html",
    "https://sandbox.vnpaytest.vn/paymentv2/vpcpay.html?x=1",
  ])("rejects a non-allowlisted payment URL %s", (url) => {
    expect(envSchema.safeParse({ ...base, VNPAY_PAYMENT_URL: url }).success).toBe(false);
  });
  it("accepts the specifically supplied sandbox URL", () => {
    expect(
      envSchema.parse({
        ...base,
        VNPAY_PAYMENT_URL: "https://sandbox.vnpaytest.vn/paymentv2/vpcpay.html",
      }).VNPAY_PAYMENT_URL,
    ).toContain("sandbox.vnpaytest.vn");
  });
  it("allows mock-only with empty VNPay secrets and rejects missing credentials when enabled", () => {
    expect(loadEnv(envSchema, base).VNPAY_ENABLED).toBe(false);
    expect(() => loadEnv(envSchema, { ...base, VNPAY_ENABLED: "true" })).toThrow(
      /VNPAY_HASH_SECRET/,
    );
  });
  it.each([
    { MOCK_DELAY_MS: "100", MOCK_MAX_DELAY_MS: "99" },
    { MOCK_SUCCESS_RATE: "1.1" },
    { MOCK_DUPLICATE_IPN: "yes" },
    { VNPAY_RETURN_URL: "invalid" },
  ])("rejects invalid configuration %o", (patch) => {
    expect(() => loadEnv(envSchema, { ...base, ...patch })).toThrow();
  });
  describe("MOCK_PAYMENT_ENABLED", () => {
    it("is disabled by default", () => {
      expect(loadEnv(envSchema, base).MOCK_PAYMENT_ENABLED).toBe(false);
      expect(loadEnv(envSchema, { ...base, NODE_ENV: "production" }).MOCK_PAYMENT_ENABLED).toBe(
        false,
      );
    });
    it.each(["development", "test"])("can be enabled when NODE_ENV=%s", (NODE_ENV) => {
      expect(
        loadEnv(envSchema, { ...base, NODE_ENV, MOCK_PAYMENT_ENABLED: "true" })
          .MOCK_PAYMENT_ENABLED,
      ).toBe(true);
    });
    it("refuses to start when enabled with NODE_ENV=production", () => {
      expect(() =>
        loadEnv(envSchema, { ...base, NODE_ENV: "production", MOCK_PAYMENT_ENABLED: "true" }),
      ).toThrow(/MOCK_PAYMENT_ENABLED/);
    });
    it("rejects non-boolean values", () => {
      expect(() => loadEnv(envSchema, { ...base, MOCK_PAYMENT_ENABLED: "yes" })).toThrow();
    });
  });
});

describe("payment gateway mode (ADR-0035)", () => {
  const vnpay = {
    PAYMENT_GATEWAY_MODE: "vnpay",
    VNPAY_TMN_CODE: "ABCD1234",
    VNPAY_HASH_SECRET: "real-secret",
    VNPAY_RETURN_URL: "https://shop.example/payments/return",
    VNPAY_IPN_URL: "https://shop.example/api/payment/v1/payments/vnpay/ipn",
  };
  it("keeps legacy behaviour when the mode is unset", () => {
    const env = envSchema.parse({ ...base, MOCK_PAYMENT_ENABLED: "true" });
    expect(env.MOCK_PAYMENT_ENABLED).toBe(true);
    expect(env.VNPAY_ENABLED).toBe(false);
    expect(env.MOCK_GATEWAY_FLOW).toBe("auto");
  });
  it("mode=mock enables the interactive mock gateway and disables VNPay", () => {
    const env = envSchema.parse({
      ...base,
      PAYMENT_GATEWAY_MODE: "mock",
      VNPAY_RETURN_URL: "http://localhost:5173/payments/return",
    });
    expect(env.MOCK_PAYMENT_ENABLED).toBe(true);
    expect(env.VNPAY_ENABLED).toBe(false);
    expect(env.MOCK_GATEWAY_FLOW).toBe("interactive");
    expect(
      envSchema.parse({ ...base, PAYMENT_GATEWAY_MODE: "mock", MOCK_GATEWAY_FLOW: "auto" })
        .MOCK_GATEWAY_FLOW,
    ).toBe("auto");
  });
  it("mode=mock is refused in production and overrides a leftover VNPAY_ENABLED", () => {
    const mock = {
      ...base,
      PAYMENT_GATEWAY_MODE: "mock",
      VNPAY_RETURN_URL: "http://localhost:5173/payments/return",
    };
    expect(
      envSchema.safeParse({ ...mock, NODE_ENV: "production", AUTH_PUBLIC_KEY_PEM: undefined })
        .success,
    ).toBe(false);
    expect(envSchema.parse({ ...mock, VNPAY_ENABLED: "true" }).VNPAY_ENABLED).toBe(false);
  });
  it("mode=vnpay fails fast without the required keys and never enables the mock gateway", () => {
    for (const key of ["VNPAY_TMN_CODE", "VNPAY_HASH_SECRET", "VNPAY_RETURN_URL", "VNPAY_IPN_URL"])
      expect(envSchema.safeParse({ ...base, ...vnpay, [key]: "" }).success).toBe(false);
    expect(envSchema.safeParse({ ...base, ...vnpay, VNPAY_TMN_CODE: "short" }).success).toBe(false);
    // mode=vnpay là nguồn quyết định: cờ mock còn sót bị bỏ qua, cổng giả không bao giờ bật.
    expect(
      envSchema.parse({ ...base, ...vnpay, MOCK_PAYMENT_ENABLED: "true" }).MOCK_PAYMENT_ENABLED,
    ).toBe(false);
    const env = envSchema.parse({ ...base, ...vnpay });
    expect(env.VNPAY_ENABLED).toBe(true);
    expect(env.MOCK_PAYMENT_ENABLED).toBe(false);
    expect(env.MOCK_GATEWAY_FLOW).toBe("auto");
  });
  it("accepts only known VNPay payment/API hosts", () => {
    const ok = envSchema.safeParse({
      ...base,
      ...vnpay,
      VNPAY_PAYMENT_URL: "https://pay.vnpay.vn/vpcpay.html",
      VNPAY_REFUND_URL: "https://pay.vnpay.vn/merchant_webapi/api/transaction",
    });
    expect(ok.success).toBe(true);
    for (const url of [
      "https://pay.vnpay.vn.evil.test/vpcpay.html",
      "http://pay.vnpay.vn/vpcpay.html",
    ])
      expect(envSchema.safeParse({ ...base, ...vnpay, VNPAY_PAYMENT_URL: url }).success).toBe(
        false,
      );
  });
  it("demo tools need the mock gateway and never run in production or with VNPay", () => {
    const mock = {
      ...base,
      PAYMENT_GATEWAY_MODE: "mock",
      VNPAY_RETURN_URL: "http://localhost:5173/payments/return",
    };
    expect(envSchema.parse({ ...mock, DEMO_TOOLS_ENABLED: "true" }).DEMO_TOOLS_ENABLED).toBe(true);
    expect(envSchema.safeParse({ ...base, ...vnpay, DEMO_TOOLS_ENABLED: "true" }).success).toBe(
      false,
    );
    expect(envSchema.safeParse({ ...base, DEMO_TOOLS_ENABLED: "true" }).success).toBe(false);
    expect(
      envSchema.safeParse({
        ...mock,
        DEMO_TOOLS_ENABLED: "true",
        NODE_ENV: "production",
        AUTH_PUBLIC_KEY_PEM: undefined,
      }).success,
    ).toBe(false);
    expect(envSchema.parse(mock).DEMO_TOOLS_ENABLED).toBe(false);
  });
  it("treats empty compose env strings as unset so switching mode=vnpay does not fail startup", () => {
    const vnpayWithEmptyComposeDefaults = envSchema.parse({
      ...base,
      ...vnpay,
      MOCK_GATEWAY_FLOW: "",
      DEMO_TOOLS_ENABLED: "",
    });
    expect(vnpayWithEmptyComposeDefaults.VNPAY_ENABLED).toBe(true);
    expect(vnpayWithEmptyComposeDefaults.MOCK_PAYMENT_ENABLED).toBe(false);
    expect(vnpayWithEmptyComposeDefaults.MOCK_GATEWAY_FLOW).toBe("auto");
    expect(vnpayWithEmptyComposeDefaults.DEMO_TOOLS_ENABLED).toBe(false);

    const mockWithEmptyFlow = envSchema.parse({
      ...base,
      PAYMENT_GATEWAY_MODE: "mock",
      MOCK_GATEWAY_FLOW: "",
      DEMO_TOOLS_ENABLED: "",
      VNPAY_RETURN_URL: "http://localhost:5173/payments/return",
    });
    expect(mockWithEmptyFlow.MOCK_PAYMENT_ENABLED).toBe(true);
    expect(mockWithEmptyFlow.MOCK_GATEWAY_FLOW).toBe("interactive");
    expect(mockWithEmptyFlow.DEMO_TOOLS_ENABLED).toBe(false);

    const legacyEmptyMode = envSchema.parse({
      ...base,
      PAYMENT_GATEWAY_MODE: "",
      MOCK_PAYMENT_ENABLED: "true",
    });
    expect(legacyEmptyMode.PAYMENT_GATEWAY_MODE).toBeUndefined();
    expect(legacyEmptyMode.MOCK_PAYMENT_ENABLED).toBe(true);
    expect(legacyEmptyMode.MOCK_GATEWAY_FLOW).toBe("auto");

    expect(
      envSchema.safeParse({ ...base, ...vnpay, MOCK_GATEWAY_FLOW: "interactive" }).success,
    ).toBe(false);
  });
});

describe("payment expiry grace (ADR-0036)", () => {
  it("defaults to 30 minutes and stays within the reconciliation window", () => {
    expect(envSchema.parse(base).PAYMENT_RECONCILIATION_EXPIRY_GRACE_SEC).toBe(1800);
    const bad = [
      { PAYMENT_RECONCILIATION_EXPIRY_GRACE_SEC: "59" },
      {
        PAYMENT_RECONCILIATION_EXPIRY_GRACE_SEC: "3600",
        PAYMENT_RECONCILIATION_MAX_AGE_HOURS: "1",
      },
    ];
    for (const over of bad) expect(envSchema.safeParse({ ...base, ...over }).success).toBe(false);
  });
});
