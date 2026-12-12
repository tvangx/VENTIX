# Run report: `seed-roles` không còn ghi phải thu vào cổng `MOCK`

## Nguyên nhân

`scripts/seed-roles.mjs` phát `PaymentSucceeded` với `provider: "MOCK"` cho hai đơn không tồn tại ở cổng giả (1.400.000đ). Finance ghi `PROVIDER_RECEIVABLE(MOCK)` mà báo cáo cổng giả không bao giờ có, nên `/admin/money-flow` luôn báo lệch trên DB mới seed.

## Sửa

Đơn seed dùng `provider: "MOMO"` (đã có trong enum của `event-contracts`, không đổi hợp đồng). Chưa có adapter MoMo nào nên đây là ngăn riêng cho tiền seed. Không đụng DB của service khác, không đổi code service. Cập nhật `manual-test-by-role.md`, `demo-money-flow.md`.

## Kiểm chứng (2026-12-12, stack local `ticketing`)

Chạy một bản sao tạm của script, khác bản commit ở: namespace ID riêng, giá chia 100 (tổng 7.000đ), miền email `seedverify.ventix.local`, gốc trỏ về checkout chính để dùng dependency và `.env`.

| Kiểm tra                                   | Kết quả                                                                                    |
| ------------------------------------------ | ------------------------------------------------------------------------------------------ |
| Script chạy đủ 5 bước; chạy lại lần hai    | Đạt, số liệu không đổi                                                                     |
| `PROVIDER_RECEIVABLE(MOMO)`                | 7.000                                                                                      |
| `PROVIDER_RECEIVABLE(MOCK)`                | 400.000 trước và sau                                                                       |
| Bảng cân đối thử                           | `balanced: true`, 0 giao dịch lệch                                                         |
| DLQ mới                                    | 2 mục `booking-payment-saga` "Payment order not visible yet" (đã có từ trước); finance: 0  |
| `payout-summary` sự kiện `[SEED]` kết thúc | 2 bản ghi chưa quyết toán, ban tổ chức 3.454; `NO_BANK_ACCOUNT` (seed không tạo tài khoản) |
| Đối soát `MOMO` 7.000                      | `201`; `MOMO` về 0, `PLATFORM_CASH` +7.000                                                 |

**Chưa chạy:** trên DB mới hoàn toàn; tạo/duyệt/chuyển payout (cần nhập tài khoản ngân hàng). Đọc code: bước chuyển chỉ kiểm tổng `PLATFORM_CASH`, không xét cổng.

## Giới hạn

- DB đã seed trước đó giữ 1.400.000đ ở `MOCK`: ID đơn cố định, `payment_providers` ghi một lần, sổ cái không sửa được.
- DB demo hiện tại còn lại dữ liệu kiểm thử ở trên (doanh thu 7.000đ, 2 sự kiện `[SEED]`, 4 tài khoản `seedverify`, 2 mục DLQ).
