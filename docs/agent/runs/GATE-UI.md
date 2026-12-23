# Run report — GATE-UI: màn hình gán cổng soát vé cho ban tổ chức

- **Ngày:** 2026-12-23 · **Agent/IDE:** Claude Code · **Nhánh:** `claude/gan-cong-soat-ve-2b93d0` · **PR:** chưa mở
- **Trạng thái:** Hoàn thành (đã dựng lại stack local, chưa commit)

## 1. Yêu cầu

Bỏ bước chạy tay `gan-cong.cjs` khi demo: ban tổ chức tự gán nhân viên và vé vào cổng trên web. Người dùng giao trực tiếp, không có ID `T-xxx`; phạm vi gồm `apps/web` (Vũ) và `services/ticket` (Sơn).

## 2. Đã làm

- `GET /v1/gates?event_id=`: danh sách cổng kèm nhân viên, số vé và số vé chưa có cổng.
- `POST /v1/gates/{gateId}/tickets/unassigned`: gán mọi vé `ACTIVE`/`FROZEN` chưa có cổng, không cần biết mã vé (script cũ phải đăng nhập người mua để lấy mã).
- Trang `/organizer/gates` ("Cổng soát vé"): tạo cổng, phân công và rút nhân viên, gán vé. Kèm handler MSW.

## 3. Quyết định

| Quyết định                                              | Lý do                                                                       | Tác động                         |
| ------------------------------------------------------- | --------------------------------------------------------------------------- | -------------------------------- |
| Gán vé vẫn là thao tác bấm nút, không tự gán vé mới bán | Tự gán là chính sách nghiệp vụ chưa chốt (AGENTS.md mục 9) và cần migration | Vé bán sau khi gán phải bấm lại  |
| Không cho chia vé theo số lượng giữa các cổng           | Người mua không thấy cổng của vé nên chia ngẫu nhiên gây `WRONG_GATE`       | Cổng thứ hai chỉ nhận vé bán sau |

## 4. Kiểm chứng

| Lệnh                                              | Kết quả                                                            |
| ------------------------------------------------- | ------------------------------------------------------------------ |
| `@ticketing/ticket` lint, typecheck               | pass                                                               |
| `@ticketing/ticket test`                          | 40/40                                                              |
| `@ticketing/ticket test:int` (cả bộ)              | 117/119; 2 test `offline.int-spec` (S-403) fail                    |
| `test:int` riêng `offline`                        | 13/13                                                              |
| `@ticketing/web test`                             | 523/523 (Node 26: cần `NODE_OPTIONS=--no-experimental-webstorage`) |
| `@ticketing/web` typecheck, lint, `gen:api:check` | pass (4 warning lint có sẵn)                                       |
| `pnpm format:check`, `pnpm build`                 | pass                                                               |
| Chromium headless trên `dev:mock`                 | tạo cổng, phân công, gán vé chạy được; xem ở desktop và 390px      |

**Chưa kiểm chứng:** chạy với backend thật qua Kong; nguyên nhân 2 test offline fail khi chạy cả bộ (chạy riêng thì pass, chưa đối chiếu với `main`).

## 5. Tự review

- Atomic: gán vé khóa hàng theo thứ tự `id` và `UPDATE ... gate_id IS NULL`; test gán đồng thời hai cổng.
- Idempotency: lệnh ghi dùng `Idempotency-Key`; test gọi lại.
- Audit phát qua Outbox cùng transaction. Kiểm tra role và tenant; test staff và tenant khác bị 403.
- Không có biến môi trường, migration hay thư viện mới.

## 6. Thay đổi hợp đồng

**CONTRACT CHANGE (chỉ thêm):** hai endpoint mới trong `services/ticket/openapi.json`. Event Kafka và schema DB giữ nguyên.

## 7. Việc cần làm

- Commit và merge: lần `up --build` sau từ nhánh chưa có thay đổi này sẽ mất màn hình.
- Đăng nhập thử luồng gán cổng trên stack thật.
- Cần 2 người đọc (CODEOWNERS của `apps/`, `services/ticket/`).

## 8. Lần chạy 2: dựng lại stack local

- Build `ticketing-dev/workspace:local` từ nhánh này, chỉ tạo lại `web` và `ticket`. Image cũ giữ ở tag `ticketing-dev/workspace:before-gates`.
- Qua Kong: `GET /v1/gates` và `POST .../tickets/unassigned` trả 401 khi thiếu token (route không tồn tại trả 404); `ticket` log "service started"; web phục vụ trang mới.
- Chưa kiểm chứng: luồng có đăng nhập trên backend thật (agent không có mật khẩu tài khoản demo).
