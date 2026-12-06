# Run report — S-405 unfreeze tự động sau TicketTransferFailed

- **Ngày:** 2026-12-05 · **Nhánh:** `test/transfer-failed-no-stranded-freeze` (xếp chồng trên #190) · **Trạng thái:** Hoàn thành bằng kết luận: **không triển khai unfreeze tự động**; chỉ thêm test khóa bất biến và sửa tài liệu.

## Kết luận và lý do

Rủi ro "vé kẹt FROZEN sau thất bại" đưa ra ở #190 không thành lập. Handler chuyển quyền chỉ báo thất bại khi tổ hợp thành công không còn đúng, và với từng reason không có trạng thái nào mà unfreeze là đúng:

| Reason                                  | Trạng thái vé/binding sau thất bại                    | Unfreeze tự động sẽ…                                                          |
| --------------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------- |
| `FREEZE_NOT_ACTIVE`                     | binding đã RELEASED, vé đã về ACTIVE lúc nhả          | không làm gì                                                                  |
| `BINDING_MISMATCH` / `TICKET_NOT_FOUND` | binding hợp lệ của listing khác vẫn FROZEN            | **sai**: mở khóa vé đang bán ở listing khác                                   |
| `NOT_OWNER`                             | vé thuộc người khác                                   | **sai**: không phải việc của người bán cũ                                     |
| `TICKET_NOT_TRANSFERABLE`               | vé REVOKED/CHECKED_IN (terminal), hoặc sự kiện đã hủy | không làm gì / mâu thuẫn ADR-0016 (vé của sự kiện đã hủy chủ đích giữ FROZEN) |

Nếu cần mở khóa thủ công thì API `unfreeze` nội bộ đã làm đúng các quy tắc trên.

## Đã làm

- Test Ticket `a failed sale never strands a ticket that could be unfrozen...`: freeze đã nhả → vé ACTIVE; đơn trỏ listing của vé khác → freeze của listing đó không đổi và sau đó vẫn bán được; sự kiện đã hủy → vé giữ FROZEN và nhả freeze không đổi quy tắc.
- Sửa ADR-0023 và run report `S-405-transfer-failed.md`.

## Kiểm chứng

| Lệnh                                                                                  | Kết quả                                 |
| ------------------------------------------------------------------------------------- | --------------------------------------- |
| `... jest --config jest.int.config.js test/integration/transfer.int-spec.ts` (ticket) | 8 test pass                             |
| Phần còn lại của ticket/resale                                                        | không đổi so với #190 (chỉ thêm 1 test) |
