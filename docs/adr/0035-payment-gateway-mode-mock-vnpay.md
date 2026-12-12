# ADR-0035: Chế độ cổng thanh toán `mock | vnpay` và cổng VNPay giả lập để demo luồng tiền

- **Trạng thái:** Đã chấp nhận — chủ dự án giao tự quyết các chính sách bên dưới (phiên `feat/payment-gateway-mode-mock-vnpay`, 2026-12-11).
- **Liên quan:** ADR-0005, ADR-0009, ADR-0012, ADR-0020, ADR-0025, ADR-0030, ADR-0031; `docs/demo-money-flow.md`. Không đổi `event-contracts`.

## Bối cảnh

Trên máy local không có credential VNPay, `MockAdapter` cũ chỉ tự trả kết quả sau vài giây: không có trang thanh toán, không có IPN có chữ ký, không có `querydr`/refund, nên không trình diễn được các tình huống tiền khó nhất (IPN mất/đến trễ/lặp, lệch số tiền, hoàn tiền mất phản hồi, đối soát). Khi deploy thì phải dùng VNPay thật (sandbox rồi production) qua **cùng** luồng nghiệp vụ.

## Quyết định

1. **Một biến chọn chế độ:** `PAYMENT_GATEWAY_MODE=mock|vnpay`. Có mode thì mode là nguồn quyết định; `VNPAY_ENABLED` / `MOCK_PAYMENT_ENABLED` còn sót trong `.env` bị bỏ qua (an toàn hơn là lỗi khởi động). Không đặt mode thì giữ hành vi cũ (hai cờ) để không phá môi trường hiện có.
   - `mode=vnpay`: bắt buộc `VNPAY_TMN_CODE` (8 ký tự chữ-số), `VNPAY_HASH_SECRET`, `VNPAY_RETURN_URL`, `VNPAY_IPN_URL`; thiếu thì **không khởi động** (fail-fast). Chỉ chấp nhận host VNPay trong allowlist (sandbox, và `pay.vnpay.vn` cho production). Cổng giả không bao giờ bật.
   - `mode=mock`: **cấm khi `NODE_ENV=production`**. Mặc định `MOCK_GATEWAY_FLOW=interactive` (trang thanh toán giả); `auto` là hành vi cũ (tự trả `MOCK_OUTCOME`, dùng cho test/tải).
2. **Cổng giả nói đúng giao thức VNPay**, không phải một nhánh riêng: `MockGatewayAdapter` kế thừa `VnpayAdapter`, nên URL thanh toán, chữ ký HMAC-SHA512 (tham số xếp a–z, URL-encode), IPN (`GET`, `{RspCode,Message}`), return URL, `querydr` và `refund` (chữ ký nối bằng `|`) đi qua **cùng code** với bản thật. Khác biệt duy nhất là máy chủ cuối: cổng giả chạy trong payment-service (`/v1/mock-gateway/*`), dùng `TmnCode=MOCKTMN1` và `MOCK_GATEWAY_HASH_SECRET` riêng; `transport` gọi thẳng vào core trong tiến trình thay vì HTTP ra ngoài. Callback đến `ipn`/`return` được **định tuyến theo `vnp_TmnCode`**: `MOCKTMN1` → bộ xác minh của cổng giả, còn lại → VNPay thật. Hai bộ khóa không lẫn nhau.
3. **Kịch bản có tên, không ngẫu nhiên** (`scenarios.ts`): `SUCCESS`, `INSUFFICIENT_FUNDS` (51), `USER_CANCELLED` (24), `SUCCESS_DUPLICATE_IPN`, `SUCCESS_IPN_DELAYED` (IPN trễ, khách chưa quay lại), `SUCCESS_IPN_LOST` (cổng đã thu tiền nhưng IPN không đến → đối soát phải tự sửa), `AMOUNT_MISMATCH` (cổng thu thấp hơn đơn 1.000đ, IPN nhận `RspCode 04`), `REVERSAL` (giao dịch bị đảo, trạng thái 04). Người trình bày chọn bằng nút trên trang giả hoặc từ màn "Luồng tiền".
4. **IPN theo kiểu VNPay:** gửi lại khi không nhận `00`/`02`, tối đa `MOCK_GATEWAY_IPN_MAX_ATTEMPTS` (10), cách `MOCK_GATEWAY_IPN_RETRY_SEC`; worker chạy mỗi giây khi `PAYMENT_WORKERS_ENABLED`. Mỗi lần gửi ghi vào `mock_gateway_ipn_log`.
5. **Refund/querydr của cổng giả** (`mock_gateway_refunds`, mỗi giao dịch một refund): mã `02/03/91/93/95/97/99` theo tài liệu; `RequestId` trùng cho cùng kết quả cũ (idempotent). Cài đặt vận hành `refund_outcome = SUCCESS | REJECTED | LOST_RESPONSE`: `LOST_RESPONSE` = cổng đã hoàn nhưng phản hồi mất → refund worker ghi `UNKNOWN`, đối soát tra sổ cổng rồi chốt (không gửi lại mù); `REJECTED` → `NEEDS_MANUAL`.
6. **Công cụ demo** (`/v1/demo/*`, `GET /v1/gateway-info`): ADMIN toàn nền tảng, trả **404 trừ khi `DEMO_TOOLS_ENABLED=true`**; biến này bị schema env từ chối khi `NODE_ENV=production`, khi `mode=vnpay`, hoặc khi cổng giả không bật. Mọi thao tác đi qua đúng đường nghiệp vụ thật (IPN có chữ ký, `reconciliation`, `refund worker`, API finance); **không có đường ghi thẳng vào `payments` hay sổ cái**. `POST demo/payments/:id/age` chỉ lùi `created_at/expires_at` của payment MOCK đang PENDING để đối soát coi là quá hạn.
7. **Phí cổng (MDR) giả lập:** `MOCK_GATEWAY_FEE_BPS` (mặc định 110 = 1,10%) trên tổng thu của kỳ, làm tròn nửa-lên; báo cáo `demo/settlement-report` = gộp − hoàn − phí. Số này chỉ để minh họa luồng ghi nhận `settlement` (ADR-0030); **không phải biểu phí VNPay thật**.
8. **Finance: chỉ thêm API đọc** (cộng thêm, không đổi hợp đồng): `GET /v1/admin/finance/ledger/trial-balance` (tổng Nợ/Có theo tài khoản, `balanced`, `unbalanced_transactions`) và `GET /v1/admin/finance/ledger/entries?ref_id&kind&cursor&limit`. Chỉ ADMIN.
9. **Web:** màn `/admin/money-flow` ("Luồng tiền") và mục menu chỉ hiện khi `gateway-info` báo `mode=mock` và `demo_tools=true`; ở `vnpay`/production màn chỉ báo "công cụ demo đang tắt". Khi tạo payment MOCK, web chuyển tới trang thanh toán giả nếu `redirect_url` kết thúc bằng `/v1/mock-gateway/paymentv2/vpcpay.html`; địa chỉ khác (MockAdapter cũ `mock.invalid`) giữ hành vi cũ.

## Khác biệt giữa cổng giả và VNPay thật (phải nói rõ khi trình diễn)

| Điểm             | Cổng giả                             | VNPay thật                                      |
| ---------------- | ------------------------------------ | ----------------------------------------------- |
| Tiền             | Không có                             | Có (sandbox: thẻ test)                          |
| Kết quả          | Người trình bày chọn                 | Do ngân hàng/khách                              |
| Phí MDR          | Giả lập theo bps                     | Theo hợp đồng                                   |
| `querydr`/refund | Tra sổ nội bộ, mã theo tài liệu      | Máy chủ VNPay                                   |
| File đối soát    | `demo/settlement-report` (JSON)      | File VNPay cấp, định dạng riêng (chưa tích hợp) |
| Thời gian        | Rút ngắn (đối soát 60s, pending 20s) | Theo cấu hình thật                              |

## Chưa xác minh với VNPay thật

Đọc tài liệu sandbox ngày 2026-12-11. Còn mở và **cần chạy thử với credential sandbox trước khi tin**: (a) thuật toán băm của `querydr`/`refund` (đang HMAC-SHA512 như tài liệu mô tả chung); (b) `vnp_Amount` trong phản hồi `querydr`/`refund` có ×100 hay không (đang giả định ×100; lệch thì thành `AMOUNT_MISMATCH` mở, không áp dụng sai); (c) URL production `https://pay.vnpay.vn/vpcpay.html` và `https://pay.vnpay.vn/merchant_webapi/api/transaction` được thêm vào allowlist theo thông lệ, **VNPay cấp URL chính thức khi go-live**; nếu khác thì env bị từ chối lúc khởi động (an toàn, sửa allowlist); (d) định dạng file đối soát của VNPay chưa có tài liệu công khai nên chưa tự động nhập; (e) quyền gọi `querydr`/`refund` của merchant và hạn mức.

## Hệ quả

- (+) Trình diễn được toàn bộ luồng tiền offline, và cùng code ký/xác minh chạy ở sandbox thật; có vector kiểm thử chữ ký tính độc lập bằng `openssl`.
- (+) Mặc định an toàn: production không thể bật cổng giả hay công cụ demo (schema env + test).
- (−) Hai nhánh cấu hình (mode mới và cờ cũ) cùng tồn tại tới khi bỏ cờ cũ; dùng mode để tránh nhầm.
- (−) `mock_gateway_*` là bảng trong DB payment chỉ để demo; vẫn được migrate ở production (trống, không dùng). Chấp nhận để tránh nhánh migration theo môi trường.
- Đề xuất theo sau: tích hợp file đối soát thật của VNPay khi có mẫu; thêm `PaymentReconciled` event cho notification (đã nêu ở ADR-0031).
