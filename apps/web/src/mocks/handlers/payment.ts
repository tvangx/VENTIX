import { http, HttpResponse } from "msw";
import { SERVICE_PREFIX, type PaymentPaths } from "@/lib/api";
import { API_BASE_URL } from "@/lib/http/client";
import { mockId, state } from "../db";
import { markOrderSeatsSold } from "./booking";
import { openPickup } from "./merch";
import { issueTickets } from "./ticket";
import { authenticate, idempotent, mockService, problem, UUID_RE } from "./typed";

const api = mockService<PaymentPaths>(SERVICE_PREFIX.payment);

/** Trang frontend nhận kết quả VNPay. */
export const VNPAY_RETURN_PATH = "/payments/return";

function paid(paymentId: string): void {
  const payment = state.payments.get(paymentId);
  const order = payment && state.orders.get(payment.orderId);
  if (!order || order.status === "CONFIRMED") return;
  order.status = "CONFIRMED";
  markOrderSeatsSold(order);
  issueTickets(order);
  openPickup(order);
}

const RECONCILE_COOLDOWN_MS = 60_000;

/** ADMIN toàn sàn: token không gắn organizer (như server, admin có tenant bị 403). */
function platformAdmin(request: Request) {
  const auth = authenticate(request);
  if (!auth.ok) return { error: auth.response };
  if (!auth.roles.includes("ADMIN")) {
    return { error: problem(403, "FORBIDDEN", "Cần quyền Admin") };
  }
  if (auth.grant.organizerId !== null) {
    return { error: problem(403, "FORBIDDEN", "Cần Admin toàn sàn, không gắn ban tổ chức") };
  }
  return { userId: auth.grant.userId };
}

/** Phân trang cursor theo `id` của dòng cuối trang trước. */
function cursorPage<T extends { id: string }>(rows: T[], cursor: string | null, limit: number) {
  const start = cursor ? rows.findIndex((row) => row.id === cursor) + 1 : 0;
  const items = rows.slice(start, start + limit);
  const last = items[items.length - 1];
  return { items, next_cursor: start + limit < rows.length && last ? last.id : null };
}

export const paymentHandlers = [
  // Endpoint công khai ngoài OpenAPI (ADR-0035). Mặc định công cụ demo tắt; test màn "Luồng tiền" ghi đè.
  http.get(`*${API_BASE_URL}${SERVICE_PREFIX.payment}/v1/gateway-info`, () =>
    HttpResponse.json({ mode: "mock", mock_flow: "auto", demo_tools: false }),
  ),
  api.get("/v1/whoami", ({ request }) => {
    const auth = authenticate(request);
    if (!auth.ok) return auth.response;
    return HttpResponse.json({ userId: auth.grant.userId, roles: auth.roles });
  }),

  api.post("/v1/payments", async ({ request }) => {
    const auth = authenticate(request);
    if (!auth.ok) return auth.response;
    const key = request.headers.get("Idempotency-Key") ?? "";
    if (!UUID_RE.test(key)) return problem(400, "INVALID_INPUT", "Thiếu Idempotency-Key (UUID)");
    const body = await request.json();
    if (!!body?.order_id === !!body?.resale_order_id) {
      return problem(400, "INVALID_INPUT", "Cần đúng một trong order_id hoặc resale_order_id");
    }
    if (body.resale_order_id) {
      const resale = state.resaleOrders.get(String(body.resale_order_id));
      if (!resale) return problem(409, "ORDER_NOT_READY", "Đơn resale chưa sẵn sàng thanh toán");
      if (resale.buyer_id !== auth.grant.userId) {
        return problem(403, "PAYMENT_FORBIDDEN", "Không phải đơn của bạn");
      }
      if (resale.status !== "AWAITING_PAYMENT" || Date.parse(resale.expires_at) <= Date.now()) {
        return problem(409, "PAYABLE_EXPIRED", "Đơn đã thanh toán hoặc hết hạn");
      }
      // Thanh toán thành công: tiền vào escrow (PAID); vé sang tên ở lần hỏi đơn kế tiếp.
      resale.status = "PAID";
      resale.version += 1;
      const redirect =
        body.provider === "MOCK"
          ? `https://mock.invalid/payments/${resale.id}`
          : `${new URL(request.url).origin}${VNPAY_RETURN_PATH}?vnp_ResponseCode=00&vnp_TxnRef=${resale.id}`;
      return HttpResponse.json({ redirect_url: redirect }, { status: 201 });
    }
    const idem = idempotent<{ redirect_url: string }>(`payment:${auth.grant.userId}`, key, body);
    if (idem.conflict) {
      return problem(422, "IDEMPOTENCY_KEY_REUSED", "Idempotency-Key đã dùng cho yêu cầu khác");
    }
    if (idem.replay) return HttpResponse.json(idem.replay, { status: 201 });

    const order = state.orders.get(String(body.order_id));
    if (!order) return problem(409, "ORDER_NOT_READY", "Đơn chưa sẵn sàng thanh toán");
    if (order.user_id !== auth.grant.userId) {
      return problem(403, "PAYMENT_FORBIDDEN", "Không phải đơn của bạn");
    }
    if (order.status !== "AWAITING_PAYMENT" || Date.parse(order.expires_at) <= Date.now()) {
      return problem(409, "PAYABLE_EXPIRED", "Đơn đã thanh toán hoặc hết hạn");
    }
    const paymentId = mockId("50000000");
    state.payments.set(paymentId, { orderId: order.id, amount: order.total_amount_vnd });

    let redirectUrl: string;
    if (body.provider === "MOCK") {
      // Giống MockAdapter của payment-service: thành công ngay, URL không dẫn tới đâu.
      paid(paymentId);
      redirectUrl = `https://mock.invalid/payments/${paymentId}`;
    } else {
      // Giả VNPay redirect người dùng về trang return của frontend với kết quả thành công.
      const query = new URLSearchParams({
        vnp_TmnCode: "MOCKTMN",
        vnp_Amount: String(order.total_amount_vnd * 100),
        vnp_BankCode: "NCB",
        vnp_OrderInfo: `Thanh toan don ${order.id}`,
        vnp_TransactionNo: "14000000",
        vnp_ResponseCode: "00",
        vnp_TransactionStatus: "00",
        vnp_TxnRef: paymentId,
        vnp_SecureHash: "mock",
      });
      redirectUrl = `${new URL(request.url).origin}${VNPAY_RETURN_PATH}?${query}`;
    }
    const response = { redirect_url: redirectUrl };
    idem.save(response);
    return HttpResponse.json(response, { status: 201 });
  }),

  api.get("/v1/admin/refunds", ({ request }) => {
    const auth = authenticate(request);
    if (!auth.ok) return auth.response;
    if (!auth.roles.includes("ADMIN")) return problem(403, "FORBIDDEN", "Cần quyền Admin");
    const query = new URL(request.url).searchParams;
    const status = query.get("status");
    const orderId = query.get("order_id");
    if (orderId && !UUID_RE.test(orderId)) {
      return problem(400, "VALIDATION_FAILED", "order_id phải là UUID");
    }
    const sort = query.get("sort") ?? "created_at_desc";
    if (sort !== "created_at_desc" && sort !== "created_at_asc") {
      return problem(400, "VALIDATION_FAILED", "sort không hợp lệ");
    }
    // Như server: mặc định mới nhất trước.
    const matched = state.refunds.filter(
      (refund) =>
        (!status || refund.status === status) && (!orderId || refund.order_id === orderId),
    );
    const items = sort === "created_at_desc" ? [...matched].reverse() : matched;
    return HttpResponse.json({ items, next_cursor: null });
  }),

  // Hoàn một đơn đã thanh toán: mock coi như hoàn xong ngay.
  api.post("/v1/admin/refunds", async ({ request }) => {
    const auth = authenticate(request);
    if (!auth.ok) return auth.response;
    if (!auth.roles.includes("ADMIN")) return problem(403, "FORBIDDEN", "Cần quyền Admin");
    const body = await request.json();
    const order = state.orders.get(String(body?.order_id));
    if (!order || order.status !== "CONFIRMED") {
      return problem(409, "PAYMENT_NOT_REFUNDABLE", "Đơn chưa thanh toán hoặc đã hoàn");
    }
    if (state.refunds.some((refund) => refund.order_id === order.id)) {
      return problem(409, "PAYMENT_NOT_REFUNDABLE", "Đơn đã có lệnh hoàn");
    }
    const now = new Date().toISOString();
    const refund = {
      id: mockId("52000000"),
      payment_id: mockId("50000000"),
      purpose: "ORDER" as const,
      order_id: order.id,
      resale_order_id: null,
      batch_id: null,
      amount_vnd: String(order.total_amount_vnd),
      reason: String(body?.reason ?? ""),
      status: "SUCCEEDED" as const,
      attempts: 1,
      next_attempt_at: null,
      last_error: null,
      provider_refund_id: null,
      created_at: now,
      updated_at: now,
    };
    state.refunds.push(refund);
    return HttpResponse.json(refund, { status: 201 });
  }),

  // ---------- Đối soát với cổng (ADR-0031): chỉ Admin toàn sàn (token không gắn tenant) ----------
  api.get("/v1/admin/payment-reconciliation/runs", ({ request }) => {
    const admin = platformAdmin(request);
    if (admin.error) return admin.error;
    // Đợt đang chạy tự hoàn tất ở lần hỏi kế tiếp (server thật chạy nền).
    for (const run of state.reconciliation.runs) {
      if (run.status !== "RUNNING") continue;
      run.status = "COMPLETED";
      run.finished_at = new Date().toISOString();
      run.scanned = [...state.orders.values()].filter(
        (o) => o.status === "AWAITING_PAYMENT",
      ).length;
      run.matched = run.scanned;
    }
    const query = new URL(request.url).searchParams;
    return HttpResponse.json(
      cursorPage(
        [...state.reconciliation.runs].reverse(),
        query.get("cursor"),
        Number(query.get("limit")) || 20,
      ),
    );
  }),

  api.get("/v1/admin/payment-reconciliation/runs/{id}/discrepancies", ({ request, params }) => {
    const admin = platformAdmin(request);
    if (admin.error) return admin.error;
    if (!state.reconciliation.runs.some((run) => run.id === params.id)) {
      return problem(404, "RECONCILIATION_RUN_NOT_FOUND", "Không tìm thấy đợt đối soát");
    }
    const query = new URL(request.url).searchParams;
    const rows = state.reconciliation.discrepancies.filter((row) => row.run_id === params.id);
    return HttpResponse.json(
      cursorPage(rows, query.get("cursor"), Number(query.get("limit")) || 20),
    );
  }),

  api.post("/v1/admin/payment-reconciliation/run", ({ request }) => {
    const admin = platformAdmin(request);
    if (admin.error) return admin.error;
    const key = request.headers.get("Idempotency-Key") ?? "";
    if (!key || key.length > 200) {
      return problem(400, "INVALID_IDEMPOTENCY_KEY", "Cần Idempotency-Key");
    }
    const idem = idempotent<{ id: string; status: string }>(
      `payment:reconcile:${admin.userId}`,
      key,
      {},
    );
    if (idem.replay) return HttpResponse.json(idem.replay, { status: 202 });
    const runs = state.reconciliation.runs;
    if (runs.some((run) => run.status === "RUNNING")) {
      return problem(409, "RECONCILIATION_RUNNING", "Đang có đợt đối soát chạy");
    }
    const last = runs.filter((run) => run.trigger === "MANUAL").at(-1);
    const waitMs = last ? Date.parse(last.run_at) + RECONCILE_COOLDOWN_MS - Date.now() : 0;
    if (waitMs > 0) {
      return problem(429, "RECONCILIATION_RATE_LIMITED", "Vừa chạy đối soát gần đây", {
        retry_after_seconds: Math.ceil(waitMs / 1000),
      });
    }
    const run = {
      id: mockId("53000000"),
      trigger: "MANUAL" as const,
      status: "RUNNING" as const,
      run_at: new Date().toISOString(),
      finished_at: null,
      scanned: 0,
      matched: 0,
      mismatched: 0,
      applied: 0,
      errored: 0,
      requested_by: admin.userId,
    };
    runs.push(run);
    const response = { id: run.id, status: "RUNNING" };
    idem.save(response);
    return HttpResponse.json(response, { status: 202 });
  }),

  // Mỗi sự kiện một lô, nên dùng luôn ID sự kiện làm ID lô.
  api.post("/v1/admin/refund-batches", async ({ request }) => {
    const auth = authenticate(request);
    if (!auth.ok) return auth.response;
    if (!auth.roles.includes("ADMIN")) return problem(403, "FORBIDDEN", "Cần quyền Admin");
    const body = await request.json();
    return HttpResponse.json({ id: body.event_id }, { status: 201 });
  }),

  api.get("/v1/admin/refund-batches/{id}", ({ request, params }) => {
    const auth = authenticate(request);
    if (!auth.ok) return auth.response;
    if (!auth.roles.includes("ADMIN")) return problem(403, "FORBIDDEN", "Cần quyền Admin");
    const total = [...state.orders.values()].filter(
      (order) => order.event_id === params.id && order.status === "CONFIRMED",
    ).length;
    const counts = { total, succeeded: total, pending: 0, needs_manual: 0 };
    return HttpResponse.json({ id: params.id, event_id: params.id, ...counts });
  }),

  // Bản thật chỉ kiểm chữ ký; trạng thái đơn đổi qua IPN. Mock gộp IPN vào đây cho đủ luồng UI.
  api.get("/v1/payments/vnpay/return", ({ request }) => {
    const query = new URL(request.url).searchParams;
    const succeeded =
      query.get("vnp_ResponseCode") === "00" && query.get("vnp_TransactionStatus") === "00";
    const paymentId = query.get("vnp_TxnRef") ?? "";
    if (succeeded) paid(paymentId);
    return HttpResponse.json({
      signature_valid: state.payments.has(paymentId),
      provider_succeeded: succeeded,
    });
  }),
];
