# ERD Notification — V-404

Nguồn triển khai: `services/notification/prisma/schema.prisma` và migration `notification_init`.
Tương ứng architecture-v2 mục 5.8. `user_id`, `order_id` là UUID tham chiếu logic sang service khác, không FK/JOIN chéo DB.

```mermaid
erDiagram
  templates ||--o{ notifications : renders
  notifications ||--o{ delivery_logs : tries
```

| Bảng          | Các trường chính / ràng buộc                                                                    |
| ------------- | ----------------------------------------------------------------------------------------------- |
| templates     | unique (code, channel), channel EMAIL/INAPP, title, body, link; tạo sẵn trong migration         |
| notifications | user_id, template_id, payload, status PENDING/SENT/FAILED, dedupe_key unique, attempts, read_at |
| delivery_logs | notification_id, provider, status, error (chỉ lưu mã lỗi)                                       |
| user_contacts | user_id PK, email lấy từ identity                                                               |
| order_owners  | order_id PK, user_id; `OrderExpired` và `OrderCancelled` không kèm user_id                      |

Bảng kỹ thuật: `processed_events`.

`device_tokens`, `user_preferences`, `campaigns` trong architecture-v2 chưa có task nên chưa tạo.
