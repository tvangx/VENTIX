# Run report — Issue #132 fix(payment): tắt cổng MOCK ở production

- **Ngày:** 2026-12-05 · **Agent/IDE:** Claude Code · **Nhánh:** `fix/payment-i132-disable-mock-gateway` · **PR:** chưa mở
- **Trạng thái:** Hoàn thành (test:int/test:conc chạy ở lần chạy 2)

## 1. Kiểm tra điều kiện (Bước 0)

- Issue [#132](https://github.com/tvangx/VENTIX/issues/132), không có ID `T-xxx`; Tuấn chỉ định rõ issue này. Không có phụ thuộc trong STATUS.md.
- Spec đủ rõ. Vùng sửa (`services/payment`, `infra/`, `.env.example`) đều thuộc Tuấn theo CODEOWNERS. Không đổi hợp đồng Kafka/OpenAPI (provider vẫn là `VNPAY | MOCK`; chỉ thêm đường lỗi 503 đã có trong OpenAPI).
- Giả định: (1) cờ chỉ chặn **tạo payment mới**; payment MOCK đã tồn tại, IPN nội bộ và worker hoàn tiền MOCK vẫn chạy để không kẹt dữ liệu cũ. (2) Lỗi 503 dùng cùng mã `PROVIDER_UNAVAILABLE` như VNPay.

## 2. Kế hoạch (viết TRƯỚC khi code)

- `services/payment/src/config/env.schema.ts`: thêm `MOCK_PAYMENT_ENABLED` (mặc định `false`); `superRefine` từ chối khi `NODE_ENV=production` và cờ bật (service fail-fast lúc khởi động qua `loadEnv`).
- `services/payment/src/modules/payments/payment.service.ts`: `provider === "MOCK" && !MOCK_PAYMENT_ENABLED` → `503 PROVIDER_UNAVAILABLE`.
- `.env.example` (gốc), `services/payment/.env.example`, `infra/compose/docker-compose.dev-apps.yml`: thêm/bật cờ cho dev. `docker-compose.apps.yml` (production) không đặt cờ → mặc định tắt.
- `services/payment/test/support/payment.ts` và test dùng MOCK: bật cờ trong rawEnv.
- Test mới: unit env schema (mặc định false, bật khi production bị từ chối, bật khi development/test được); integration: cổng tắt thì không tạo payment cho đơn ORDER lẫn RESALE.
- `services/payment/README.md`: ghi biến mới. Tìm thêm load test/k6 đang dùng MOCK.
- Rủi ro: tắt mặc định làm mọi test/flow dev đang dùng MOCK trả 503 nếu sót chỗ bật cờ.

## 3. Đã làm

- `MOCK_PAYMENT_ENABLED` (mặc định `false`) trong `env.schema.ts`; `NODE_ENV=production` + cờ bật → `loadEnv` ném lỗi, service không khởi động (`main.ts` fail-fast).
- `PaymentService.create`: provider MOCK khi cờ tắt → `503 PROVIDER_UNAVAILABLE`, cùng đường với VNPay, nằm trong transaction nên không insert payment (áp dụng cho cả `purpose=RESALE` vì dùng chung `create`).
- Bật cờ cho dev: `.env.example` (gốc), `services/payment/.env.example` (để `false` theo mặc định an toàn), `docker-compose.dev-apps.yml` (`${MOCK_PAYMENT_ENABLED:-true}`), `test/support/payment.ts`. `docker-compose.apps.yml` (production) không đặt → tắt.
- Test: 4 nhóm unit cho env schema; 2 integration (ORDER, RESALE) kiểm tra 503 và không có dòng `payments`.
- README payment: mô tả cờ.

## 4. Quyết định và lệch so với spec

| Quyết định                                                               | Lý do                                                                                                    | Tác động                           |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| Cờ chỉ chặn tạo payment mới; worker MOCK/hoàn tiền MOCK giữ nguyên       | Tránh kẹt payment/refund MOCK đã tồn tại; production không có dữ liệu MOCK vì trước đó mới chỉ là rủi ro | Không đổi hành vi dữ liệu cũ       |
| `services/payment/.env.example` để `false`, `.env.example` gốc để `true` | File gốc phục vụ dev với `VITE_PAYMENT_PROVIDER=MOCK`; file service giữ mặc định an toàn                 | Dev copy từ file gốc vẫn chạy MOCK |
| Không đụng `apps/web`                                                    | Issue nêu web không bị ảnh hưởng                                                                         | Không                              |

Load test: `infra/k6` và `scripts/` không tham chiếu MOCK/provider (đã grep), nên không cần đổi.

## 5. Kiểm chứng (kết quả THẬT)

| Lệnh                                         | Kết quả                                                  |
| -------------------------------------------- | -------------------------------------------------------- |
| `pnpm --filter @ticketing/payment lint`      | pass                                                     |
| `pnpm --filter @ticketing/payment typecheck` | pass (0 lỗi; cần build package phụ thuộc trước)          |
| `pnpm --filter @ticketing/payment test`      | pass, 4 suite, 46 test (trong đó 4 nhóm test mới của cờ) |
| `pnpm --filter @ticketing/payment test:int`  | **chưa chạy**                                            |
| `pnpm --filter @ticketing/payment test:conc` | **chưa chạy**                                            |
| `pnpm format:check`                          | pass                                                     |
| `pnpm build`                                 | pass, 16/16 task                                         |

**Không chạy được:** `test:int`, `test:conc` cần Testcontainers/Docker; môi trường cloud này không có Docker daemon. Hai test integration mới và việc bật cờ trong `test/support/payment.ts` chỉ được typecheck + lint, chưa được chạy. `make verify` cũng không chạy được.
`openapi:export` chạy thử chỉ đổi định dạng JSON (không đổi nội dung) nên đã hoàn lại; OpenAPI không đổi vì 503 `PROVIDER_UNAVAILABLE` đã được khai báo.

## 6. Tự review (Bước 5)

- [x] Concurrency/atomic: kiểm tra cờ không có bước kiểm-tra-rồi-ghi; không đổi
- [x] Idempotency: lỗi 503 xảy ra trước insert, retry cùng key an toàn
- [x] Outbox/Inbox: không đổi
- [x] Bảo mật/PII: thêm lớp chặn cổng giả ở production, không log gì mới
- [x] Env + `.env.example` + schema: đã đủ
- [x] Log/metric: dùng filter lỗi sẵn có (request_id)
- [x] Không còn `any`/`console.log`/TODO thiếu ID

## 7. Tài liệu đã cập nhật

README payment. STATUS.md: không có dòng cho Issue #132 nên không cập nhật. OpenAPI/ERD/ADR: không cần.

## 8. Thay đổi hợp đồng / thư viện mới

- Hợp đồng: không · Thư viện mới: không

## 9. Việc cần Tuấn làm / rủi ro / việc theo sau

- Chạy `pnpm --filter @ticketing/payment test:int test:conc` trên máy có Docker.
- Môi trường dev/staging nào chạy `NODE_ENV=production` nhưng vẫn cần MOCK sẽ không khởi động được (đúng chủ ý); bản demo dùng `docker-compose.apps.yml` với VNPAY nên không bị ảnh hưởng.
- Web dev (`VITE_PAYMENT_PROVIDER=MOCK`) cần `MOCK_PAYMENT_ENABLED=true` ở payment; compose dev đã mặc định bật.

## 10. Lần chạy 2 — kiểm chứng có Docker (2026-12-05)

| Lệnh                                         | Kết quả                                                      |
| -------------------------------------------- | ------------------------------------------------------------ |
| `pnpm --filter @ticketing/payment test:int`  | PASS 44/44, 7 suite (gồm 2 test mới ORDER/RESALE khi cờ tắt) |
| `pnpm --filter @ticketing/payment test:conc` | PASS 9/9, 2 suite                                            |
