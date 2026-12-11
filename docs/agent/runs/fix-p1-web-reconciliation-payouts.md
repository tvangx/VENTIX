# Run report — fix(web): đối soát, payout resale, hoàn tiền, banner, đăng nhập

- **Ngày:** 2026-12-11 · **Agent/IDE:** Claude Code · **Nhánh:** `claude/fix-p1-web-reconciliation-payouts-c4d951` · **PR:** xem mô tả PR
- **Trạng thái:** Hoàn thành (trừ hai mục G ghi ở mục 4)

## 1. Kiểm tra điều kiện

- Chỉ sửa `apps/web` (+ run report). Không đổi hợp đồng, không sửa `services/`, `infra/`. Người giao việc cho phép tự quyết các điểm trước đây cần Tuấn duyệt.
- Giả định: tham số điều hướng sau đăng nhập là `next` (không phải `redirect`); "ban tổ chức đã duyệt" = có membership vai trò ORGANIZER trong `/auth/me`.

## 2. Kế hoạch

Sửa `lib/finance`, trang Đối soát/Tài chính/Hoàn tiền; thêm payout resale (người bán + Admin) với mock MSW; sửa banner/ảnh; redirect theo vai trò. Mỗi thay đổi có test Vitest + MSW gồm ca lỗi.

## 3. Đã làm

- **A Đối soát:** hiện lỗi tải (không còn nhầm thành "chưa có"), nút "Xem thêm", checklist điều kiện (tài khoản sàn, công nợ phải thu `provider_receivable`, quỹ sàn, cảnh báo thiếu khóa mã hóa) kèm link `/admin/finance`, nút "Điền tối đa", `bank_reference` ≥ 3 ký tự, `parseVndInput` từ chối `.`/`,` thay vì bỏ âm thầm. Mock: `EXCEEDS_PROVIDER_RECEIVABLE`, `DUPLICATE_BANK_REFERENCE`, phân trang thật.
- **B Lỗi tài chính:** bổ sung toàn bộ mã nêu trong brief; mã lạ dùng `problem.detail` (chỉ khi < 500); số tài khoản chuẩn hóa bỏ `-`; `newUuid()` có fallback ngoài secure context; `useIdempotentMutation` giữ cùng Idempotency-Key khi retry cùng dữ liệu, đổi dữ liệu hoặc sau thành công thì sinh khóa mới (áp dụng cho mọi mutation finance).
- **C Payout resale:** `/account/payouts` (tài khoản nhận tiền che số + danh sách khoản chờ nhận, ẩn ghi chú nội bộ), `/admin/resale-payouts` (lọc trạng thái/xử lý quỹ, duyệt/tạm giữ/tiếp tục/từ chối/chi trả/trả lại/sung công theo state machine ADR-0025, xem số tài khoản, xác nhận + lý do, link sang Đối soát khi thiếu quỹ), mục nav, link từ trang Tài khoản, mock `resale-payouts.ts`.
- **D Hoàn tiền:** mặc định "Tất cả", sắp mới nhất trước (phía FE trong dữ liệu đã tải), cảnh báo `VNPAY_REFUND_ENABLED` khi PENDING > 1 giờ, câu chữ NEEDS_MANUAL ("Thử lại đối soát" không tự đánh dấu đã hoàn, theo ADR-0020).
- **E Tài chính:** tile `seller_payable`, `unclaimed_seller_funds`; lọc + tìm theo tên bảng sự kiện, trạng thái rỗng phân biệt "chưa có sự kiện" với "đã lọc hết". Trang Quyết toán: thông điệp `INSUFFICIENT_PLATFORM_CASH` có hướng dẫn + link Đối soát (đã có sẵn nút).
- **F Banner:** bỏ mặc định `localhost:9000` (dùng `background_url`/`image_url` server trả); lỗi PUT kho ảnh báo riêng; giới hạn dung lượng lấy từ `max_bytes` ở presign (sơ bộ 10 MiB trước đó); reset `input.value`; `thumbnailSrc` cho thẻ nhỏ/gợi ý tìm kiếm; `isSafeImageUrl` cho phép http cùng hostname trang (IP LAN) hoặc origin kho ảnh cấu hình, vẫn chặn `javascript:`/`data:`/http host lạ; trang duyệt sự kiện hiện banner khi có `banner_url`.
- **G:** đăng nhập không có `next` → Admin `/admin`, ban tổ chức `/organizer`, khác `/`; trang Tài khoản có link `/staff/` cho STAFF.

## 4. Quyết định và lệch so với spec

| Quyết định                                                | Lý do                                                  | Tác động                                                 |
| --------------------------------------------------------- | ------------------------------------------------------ | -------------------------------------------------------- |
| Không ẩn nút Google                                       | API công khai không cho biết server có cấu hình Google | Giữ nguyên                                               |
| Sắp xếp hoàn tiền phía FE                                 | API `/v1/admin/refunds` không có tham số sort          | Chỉ sắp trong các trang đã tải                           |
| Form Đối soát chỉ cảnh báo khi receivable = 0, không chặn | BE là nguồn kiểm tra cuối                              | Tránh chặn nhầm khi số liệu cũ                           |
| `ai.d.ts`/`generated/*` không đưa vào PR                  | Prettier lỡ chạm, đã `git checkout`                    | `gen:api:check` vẫn lỗi do `ai` lỗi thời (ngoài phạm vi) |

### Đề xuất BE (không làm, không phải CONTRACT CHANGE trong PR này)

- Thêm `banner_url`/`thumbnail_url` vào `EventResponse` của admin (CONTRACT CHANGE additive): FE đã sẵn sàng hiển thị khi có.
- `GET /v1/admin/refunds` nhận `sort`/`order` để sắp mới nhất trước phía server.
- Endpoint công khai báo trạng thái cấu hình Google OAuth để ẩn nút khi chưa bật.
- `ResalePayoutResponse` chưa có tên/email người bán và mã sự kiện: Admin chỉ thấy 8 ký tự đầu của `seller_id`/`resale_order_id`.

## 5. Kiểm chứng (kết quả thật, máy Node v26, repo cần Node 20)

| Lệnh                                                                          | Kết quả                                                                                           |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `pnpm --filter @ticketing/web lint`                                           | 0 lỗi, 2 cảnh báo `react-refresh/only-export-components` (export hàm tiện ích từ file trang)      |
| `pnpm --filter @ticketing/web typecheck`                                      | pass                                                                                              |
| `NODE_OPTIONS=--no-experimental-webstorage pnpm --filter @ticketing/web test` | 49 file, 391 test pass, 0 fail (chạy trước khi sửa lint `Date.now`; sau đó chạy lại file refunds) |
| `pnpm format:check`                                                           | pass                                                                                              |
| `pnpm --filter @ticketing/web build`                                          | pass                                                                                              |

Không chạy được: `gen:api:check` (lỗi sẵn do `ai` lỗi thời, ngoài phạm vi); `pnpm install` toàn repo offline thiếu `@google/genai` nên cài lọc `--filter @ticketing/web...`. Chưa thử trên Node 20 và chưa kiểm tra bằng trình duyệt thật với backend thật.

## 6. Tự review

- [x] Concurrency/idempotency: Idempotency-Key tái dùng khi retry; thao tác trạng thái do BE kiểm tra điều kiện.
- [x] Không log token/PII; số tài khoản chỉ hiện đầy đủ khi Admin bấm xem (BE ghi audit).
- [x] Không có biến môi trường mới; không `any`, không `console.log`.
- [x] Hợp đồng: không đổi.
