# Run report — ISSUE-158 test quá giờ khi nhiều gói chạy cùng lúc

- **Ngày:** 2026-12-05 · **Nhánh:** `ci/i158-flaky-test-timeout` · **PR:** chưa mở
- **Trạng thái:** Hoàn thành (Tuấn quyết định chưa thêm `--concurrency`)

## 1. Kiểm tra điều kiện

- Không có ID `T-xxx`; việc được giao theo Issue #158. Không có phụ thuộc.

## 2. Kế hoạch

- Sửa: `packages/auth-guard/jest.config.js`, `services/identity/jest.config.js`. Không chạm CI, hợp đồng, vùng người khác (CODEOWNERS: packages/* thuộc Tuấn; identity nằm ngoài vùng của Tuấn, chỉ thêm 1 dòng cấu hình test).
- Rủi ro: không.

## 3. Nguyên nhân gốc

- Cả 3 test lỗi sinh khóa RSA-2048 (`generateKeyPair("RS256")`) ngay trong thân test. Việc này tốn CPU, thời gian dao động mạnh khi Turbo chạy nhiều gói song song trên runner ít nhân.
- Jest (auth-guard, identity) dùng `testTimeout` mặc định 5s. `apps/staff-pwa` đã được nâng lên 30s ở #156.

## 4. Quyết định

| Quyết định                                 | Lý do                                                                | Tác động                          |
| ------------------------------------------ | -------------------------------------------------------------------- | --------------------------------- |
| `testTimeout: 30_000` ở 2 jest config unit | Cùng mức với staff-pwa; không đổi thời gian CI khi test không chậm   | Test treo thật vẫn bị bắt sau 30s |
| KHÔNG đổi `pnpm test --concurrency=2`      | Làm bước test lâu hơn, ảnh hưởng thời gian CI → hỏi Tuấn             | Xem mục 9                         |
| Không hoist khóa                           | Hook `beforeAll` cũng có timeout, lợi ích nhỏ so với timeout rõ ràng | —                                 |

## 5. Kiểm chứng

| Lệnh                                                                              | Kết quả                                                    |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `pnpm turbo run test --filter=@ticketing/auth-guard --filter=@ticketing/identity` | pass: auth-guard 20/20, identity 23/23 (6 task thành công) |
| `prettier --check` 2 file config                                                  | pass                                                       |

**Chưa chạy:** lint/typecheck/build toàn repo, và không tái hiện được lỗi flaky (không có runner CI). Không xác nhận được "CI hết đỏ" cho tới khi quan sát vài lần chạy thật.

## 9. Việc cần Tuấn / rủi ro

- Đã trả lời: chưa thêm `--concurrency`. (Câu hỏi gốc: có muốn thêm `--concurrency=2` vào `pnpm test` trong `.github/workflows/ci.yml` không? Ưu: giảm tranh chấp CPU. Nhược: bước test chậm hơn. Đề xuất: chưa, quan sát sau khi nâng timeout.)
