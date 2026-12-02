# Run report — Publish chặn lệch số ghế so với số lượng vé

- **Ngày:** 2026-12-02 · **Agent/IDE:** Claude Code · **Nhánh:** `fix/event-publish-seat-count` (chồng trên nhánh #117) · **PR:** chưa mở
- **Trạng thái:** Hoàn thành (chờ push và review)

## 1. Kiểm tra điều kiện

- Phát hiện khi nghiên cứu #115/#116: `publishSeatMap` chỉ so tập hạng vé, không so số ghế với `capacity`; wizard web và hai issue đều giả định server có so.
- Người giao việc chọn ngày 2026-12-02: "Server chặn lệch số".

## 2. Kế hoạch và đã làm

- `event-lifecycle.repository.ts`: so số ghế mỗi hạng SEATED trên sơ đồ mới nhất với `capacity`; sai trả `409 SEAT_MAP_CLASS_MISMATCH` (giữ mã cũ).
- Test integration: lệch thiếu và lệch thừa đều bị chặn, sơ đồ không bị đánh dấu publish, không có outbox. Fixture seated đổi `capacity` về đúng 2 ghế.
- README event-service.

## 3. Kiểm chứng (kết quả THẬT)

| Lệnh                                               | Kết quả                |
| -------------------------------------------------- | ---------------------- |
| `pnpm --filter @ticketing/event lint`, `typecheck` | pass                   |
| `pnpm --filter @ticketing/event test`              | 79 test pass, 8 suite  |
| `pnpm --filter @ticketing/event test:int`          | 73 test pass, 12 suite |

## 4. Rủi ro / việc cần làm

- **Đổi hành vi:** sự kiện đang APPROVED có số ghế lệch `capacity` sẽ không publish được; Organizer phải sửa số lượng vé hoặc sơ đồ, mà sự kiện APPROVED không cho sửa, nên chỉ còn cách hủy. Cần kiểm dữ liệu môi trường demo trước khi triển khai.
- Chưa kiểm ở `submit`: lệch số chỉ báo lúc publish. Nên cân nhắc kiểm sớm hơn.
