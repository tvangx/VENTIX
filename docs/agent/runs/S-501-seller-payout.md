# Run report — S-501 chi trả cho người bán resale (finance)

- **Ngày:** 2026-12-06 · **Nhánh:** `feat/finance-resale-seller-payout` · **Trạng thái:** Hoàn thành backend; UI chưa làm.
- **Quyết định của người giao việc:** Admin duyệt và chuyển khoản thủ công; phí nền tảng 5%. Điểm "ai nhập tài khoản, nhập ở đâu" chưa được trả lời nên tôi chọn: người bán tự nhập qua API finance (`PUT /v1/me/payout-account`), mã hóa như tài khoản Organizer.

## Đã làm

- Migration `20261206000200_resale_seller_payouts`: mở rộng CHECK sổ cái (`RESALE_ACCRUAL`, `RESALE_PAYOUT_DISBURSED`, `SELLER_PAYABLE`, `RESALE_PAYOUT`), `seller_payout_accounts`, `resale_payouts` (unique `escrow_id`, `resale_order_id`, `bank_reference`).
- `ResalePayoutsService/Controller`: ghi nhận từ `ResaleEscrowReleased` (idempotent, advisory lock theo đơn), tài khoản người bán, danh sách/chi tiết, duyệt (chụp tài khoản), bank-details (audit), chi trả (kiểm tra `PLATFORM_CASH`, mã giao dịch duy nhất, lock quỹ sàn chung với payout organizer).
- Finance worker nhận thêm `resale.events`; env `RESALE_PLATFORM_FEE_RATE`; overview thêm `seller_payable_vnd`.
- OpenAPI, `docs/api/finance.yaml` (sinh bằng thư viện `yaml`, khớp byte với bản cũ), kiểu `apps/web` đã sinh lại (`ticket`, `finance`, `resale`; `gen:api:check` trước đó đã lệch ticket và resale).
- Tài liệu: ADR-0025, README finance.

## Lỗi tìm được nhờ test đua

Hai delivery song song cùng một escrow cùng qua bước kiểm tra rồi đụng unique index; đã thêm advisory lock theo đơn.

## Kiểm chứng

Xem bảng cuối.

## Chưa làm / rủi ro

- UI Admin duyệt/chi trả và màn hình người bán nhập tài khoản (Vũ).
- Từ chối/hủy payout, thông báo cho người bán, VAT/hóa đơn trên phí resale.
- Người bán chưa có tài khoản thì payout nằm chờ ở `PENDING_APPROVAL` (duyệt trả 409 `SELLER_ACCOUNT_REQUIRED`).
- Cần 2 người đọc: `ResalePayoutsService` (tiền, mã hóa PII, sổ cái), migration CHECK sổ cái.

| Lệnh                                      | Kết quả                                                                                                                        |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| finance lint / typecheck                  | pass / pass                                                                                                                    |
| finance `test`                            | 7 suites, 23 tests pass                                                                                                        |
| finance `test:int`                        | 11 suites, 53 tests pass (mới: `resale-payout` 5, worker Kafka thật +1; `worker`, `invoice-worker` thêm topic `resale.events`) |
| finance `test:conc`                       | 4 suites, 7 tests pass (mới: 1, 50 delivery + 20 approve + 40 pay song song)                                                   |
| web `test` (300), `lint`, `gen:api:check` | pass                                                                                                                           |
| `pnpm format:check && pnpm build`         | pass, 16/16                                                                                                                    |

Khi chạy suite đầy đủ lần đầu: `invoice-worker.int-spec` lỗi vì thiếu topic `resale.events` (Finance giờ subscribe thêm), đã sửa; một lần test đua báo lỗi kết nối khi tắt container do lần chạy int trước bị timeout để sót, chạy lại sạch.

Kiểu `apps/web` sinh lại cho `ticket`, `finance`, `resale` (trước đó đã lệch so với OpenAPI); mock resale của web thêm `item_type`, `ref_id`, `seat_id` cho khớp kiểu mới.
