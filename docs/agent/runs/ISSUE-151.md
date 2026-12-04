# Run report — Issue #151 API đếm vé đã soát cho ban tổ chức

- **Ngày:** 2026-12-03 · **Agent:** Claude Code · **Nhánh:** `feat/ticket-i151-check-in-stats` · **PR:** xem mô tả PR
- **Trạng thái:** Hoàn thành một phần (integration test chưa chạy, không có Docker)

## 1. Kiểm tra điều kiện

- Issue #151 không có dòng trong `STATUS.md` nên không có phụ thuộc để kiểm; không sửa STATUS. Endpoint dựa trên `tickets`, `ticket_events` đã có (S-401/S-402).
- Giả định: event chưa có trong `ticket_events` trả 404 `EVENT_NOT_FOUND` (khác `EVENT_NOT_READY` 409 của gate vì đây là GET đọc, không phải thao tác chờ lifecycle). Vé `FROZEN` được tính là còn hiệu lực. Không đổi hợp đồng/schema.
- Không có câu hỏi dừng: cách xác định organizer của event đã có sẵn (`ticket_events.organizer_id`, cùng cơ chế `GateRepository.event`).

## 2. Kế hoạch

- Tạo `src/modules/stats/{controller,service,repository,dto}`, sửa `app.module.ts` (3 dòng import + đăng ký), README, `openapi.json`.
- Test: unit `stats.service.spec.ts`; integration `test/integration/check-in-stats.int-spec.ts`.
- Rủi ro: song song với S-405 cùng sửa services/ticket. Chỉ thêm file mới, chạm `app.module.ts` tối thiểu; không migration.

## 3. Đã làm

- Endpoint, một SELECT `LEFT JOIN` + `count FILTER` (một snapshot), kiểm tra tenant sau khi đọc, `@Roles("ADMIN","ORGANIZER")`.
- Không có migration/index (xem mục 9).

## 4. Quyết định

| Quyết định                                            | Lý do                                                          | Tác động                                                          |
| ----------------------------------------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------- |
| 404 cho event không tồn tại với cả ADMIN và ORGANIZER | Không có dữ liệu để kiểm tenant                                | Organizer dò UUID chỉ phân biệt được tồn tại/không, UUID khó đoán |
| Không thêm index                                      | Spec ghi "cân nhắc", không migration; tránh xung đột với S-405 | Theo dõi hiệu năng polling                                        |

## 5. Kiểm chứng

| Lệnh                                             | Kết quả                                                                                                                             |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter @ticketing/ticket lint`           | pass                                                                                                                                |
| `pnpm --filter @ticketing/ticket typecheck`      | pass (gồm int-spec mới)                                                                                                             |
| `pnpm --filter @ticketing/ticket test`           | pass, 8 suite, 35 test (5 test mới)                                                                                                 |
| `pnpm --filter @ticketing/ticket openapi:export` | chạy, diff chỉ thêm endpoint (+67 dòng, sau prettier)                                                                               |
| Câu SQL trên Postgres 16 local, migration thật   | 6 vé (2 ACTIVE, 1 CHECKED_IN, 1 FROZEN, 1 REVOKED, 1 REFUNDED) → checked_in 1, total 4; event rỗng → 0/0; EXPLAIN cho thấy seq scan |

**Không chạy được:** `test:int` và `test:conc` (không có Docker/Testcontainers trong môi trường). `check-in-stats.int-spec.ts` mới chỉ qua typecheck/lint, chưa chạy. Chưa chạy `pnpm format:check && pnpm build` toàn repo.

## 6. Tự review

- Concurrency: một câu SELECT, không ghi. Idempotency: GET. Outbox/Inbox: không áp dụng. Bảo mật: role + tenant, không log PII, `no-store`. Env: không thêm. Không `any`/`console.log`.

## 7. Tài liệu đã cập nhật

OpenAPI, README ticket, run report này.

## 8. Thay đổi hợp đồng / thư viện mới

- Hợp đồng: không · Thư viện mới: không

## 9. Việc cần Tuấn làm / rủi ro

- Chạy `pnpm --filter @ticketing/ticket test:int` có Docker (hoặc xem CI).
- Quyết định có thêm index `tickets(event_id, status)` (migration riêng) trước khi web polling.
