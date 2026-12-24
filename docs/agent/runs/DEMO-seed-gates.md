# Run report — DEMO-seed-gates: vé mua mới quét được ngay khi demo

- **Ngày:** 2026-12-24 · **Agent/IDE:** Claude Code · **Nhánh:** `claude/vibrant-dijkstra-j8wgv9` · **PR:** chưa mở
- **Trạng thái:** Hoàn thành một phần (chưa chạy trên stack đầy đủ và giao diện)

## 1. Kiểm tra điều kiện (Bước 0)

- Phụ thuộc đã Done: không có. Không phải task `T-xxx` trong `TUAN_PLAN.md`, làm theo yêu cầu trực tiếp.
- Spec đủ rõ? Giả định: mọi vé mới (kể cả VIP) vào cổng chính; phân công đã thu hồi bằng tay giữ nguyên.
- Câu hỏi đã gửi Tuấn: không.

## 2. Kế hoạch

- File: `scripts/seed-demo/{lib/demo-gates.mjs, lib/safety.mjs, fix-gates.mjs, index.mjs, phases/operations.mjs, README.md}`, `Makefile`, `docs/defense-prep/31_KICH_BAN_DEMO.md`.
- Test: chạy thật trên PostgreSQL 16 tạm; không thêm test vào repo (script seed chưa có bộ test).
- Rủi ro: trigger là đối tượng DB ngoài migration; không đụng `services/`, `packages/`, hợp đồng.

## 3. Đã làm

- Trigger `seed_demo_assign_gate` gán cổng chính cho vé mới.
- Mọi sự kiện đã công bố có cổng; `staff@` trực mọi cổng của Sóng Âm.
- `make seed-demo-gates` cho môi trường đã seed.
- Kịch bản Demo 7.

## 4. Quyết định và lệch so với spec

| Quyết định                                        | Lý do                                                                                         | Tác động                                   |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------ |
| Sự kiện trên 8.000 vé: chia vé cũ đều cổng thường | «Trận cầu VENTIX 2027» có khoảng 12.400 vé, dồn một cổng sẽ vượt `TICKET_PACKAGE_MAX_TICKETS` | Vé mua mới vẫn vào cổng chính              |
| `seed-demo` gọi chung hàm với `fix-gates`         | Một đường code, không dùng số ngẫu nhiên                                                      | Số check-in, nhận merch không đổi          |
| `fix-gates` không lọc sự kiện theo ngày           | Kế hoạch dựng lại lệch mốc thời gian so với lúc seed                                          | Sự kiện đã qua cũng được bổ sung nếu thiếu |

## 5. Kiểm chứng (kết quả THẬT)

PostgreSQL 16 tạm, migration `ticket` và `merch`; đơn, vé, phiếu merch dựng mô phỏng từ `buildPlan` (không qua Kafka).

| Kiểm tra                                                | Kết quả                                                                                                                                                                     |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `seedOperations` cũ và mới, cùng `now`                  | `checkin_logs` (4.485) và `pickups` (1.257) giống hệt; chỉ khác 13.675 vé được gán cổng thêm                                                                                |
| Chèn vé bằng `ticket_user`                              | SEATED, GA vào cổng chính; sự kiện lạ: `NULL`, chèn vẫn thành công                                                                                                          |
| `fix-gates.mjs` hai lần trên dữ liệu seed bằng code cũ  | Lần 1: thêm 31 cổng, 71 phân công, 13.674 vé; lần 2: 0, dữ liệu không đổi; vé CHECKED_IN giữ nguyên                                                                         |
| `staff@`                                                | 18/18 cổng của 7 sự kiện Sóng Âm; không sự kiện nào thiếu cổng                                                                                                              |
| `TicketHandler` + `CheckinService` thật                 | cổng khác `WRONG_GATE`, cổng chính `ACCEPTED`, lặp `DUPLICATE`, cổng khác sau khi dùng `WRONG_GATE`                                                                         |
| `pnpm format:check`, `node --check` các file đổi        | pass                                                                                                                                                                        |
| `eslint` các file `.mjs` mới/đổi                        | còn lỗi `no-undef` (`process`, `console`, `URL`): cấu hình eslint không khai báo globals Node cho `scripts/`, file cũ cũng bị; `pnpm lint` (turbo) không bao gồm `scripts/` |
| `test`, `test:int`, `test:conc`, `pnpm build` toàn repo | chưa chạy (không sửa code service)                                                                                                                                          |

**Không chạy được / chưa kiểm chứng:** không có Docker daemon nên chưa chạy `make seed-demo` đầu-cuối (Kafka, service, MinIO), chưa chạy `make seed-demo-gates` qua Make, chưa thử giao diện web/staff-pwa (chặn camera, dán ảnh, Offline).

## 6. Tự review (Bước 5)

- [x] Concurrency/atomic: cổng, trigger, gán vé trong một transaction
- [x] Idempotency: chạy lại không đổi
- [x] Outbox/Inbox: không phát sự kiện mới
- [x] Bảo mật/PII: chỉ local, không production, không mật khẩu
- [x] Env: không thêm biến mới
- [x] Log: script in tóm tắt như các phase khác
- [x] Không còn TODO thiếu ID

## 7. Tài liệu đã cập nhật

README của seed-demo · `docs/defense-prep/31_KICH_BAN_DEMO.md`

## 8. Thay đổi hợp đồng / thư viện mới

- Hợp đồng: không
- Thư viện mới: không

## 9. Việc cần Tuấn làm / rủi ro / việc theo sau

- Tập dượt Demo 7 một lần trên máy demo.
- `apps/staff-pwa/README.md` còn ghi cổng 5174 chạy mock, khác compose hiện tại (vùng của Vũ, chưa sửa).
