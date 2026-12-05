# Run report — Issue #155 Test Google ID token đôi khi quá giờ trên CI

- **Ngày:** 2026-12-03 · **Agent/IDE:** Claude Code · **Nhánh:** `test/identity-t155-hoist-rsa-keygen` · **PR:** xem mô tả PR
- **Trạng thái:** Hoàn thành (chờ review)

## 1. Kiểm tra điều kiện

- Issue [#155](https://github.com/tvangx/VENTIX/issues/155), không có phụ thuộc. Spec đủ rõ, không đổi hợp đồng.

## 2. Kế hoạch

- Sửa `services/identity/src/modules/auth/google.provider.spec.ts`: sinh `otherKey` một lần trong `beforeAll`, bỏ `generateKeyPair` trong ca `rejects … mismatch`. Giữ nguyên ca và kỳ vọng.
- Rủi ro: `beforeAll` có thể quá giờ trên CI → đặt timeout riêng 30 s cho hook.

## 3. Đã làm

- Hai khóa RS256 sinh song song bằng `Promise.all` trong `beforeAll`; `otherKey` dùng chung cho ca `signature`.
- `beforeAll` có timeout 30 000 ms (mặc định Jest 5 s).
- Không còn `generateKeyPair` nào trong thân ca test.

## 4. Quyết định

| Quyết định                   | Lý do                                                             | Tác động               |
| ---------------------------- | ----------------------------------------------------------------- | ---------------------- |
| Timeout 30 s cho `beforeAll` | Issue cho phép nếu hook cũng có thể quá giờ; hook nay sinh 2 khóa | Chỉ ảnh hưởng file này |

## 5. Kiểm chứng (đã chạy thật)

| Lệnh                                          | Kết quả                    |
| --------------------------------------------- | -------------------------- |
| `pnpm --filter @ticketing/identity lint`      | pass                       |
| `pnpm --filter @ticketing/identity typecheck` | pass                       |
| `pnpm --filter @ticketing/identity test`      | 4/4 suite, 23/23 test pass |
| `prettier --check` file đã sửa                | pass                       |

Cần `pnpm install` và build các package workspace trước (`pnpm --filter '@ticketing/identity^...' build`). Chưa chạy `pnpm build` toàn repo; không cần cho thay đổi chỉ-test.
Lỗi quá giờ trên CI không tái hiện được local (ca mất ~70 ms), nên chưa chứng minh được "hết flaky"; chỉ giảm số lần sinh khóa từ 5 xuống 1 cho nhóm `rejects`.

## 6. Tự review

Không đụng concurrency/outbox/bảo mật/env. Không `any`, `console.log`, TODO.

## 7–9. Tài liệu / hợp đồng / theo sau

Không đổi tài liệu, hợp đồng, thư viện. Theo dõi CI vài lần chạy để xác nhận hết quá giờ.
