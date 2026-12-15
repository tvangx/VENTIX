# ERD Merch — V-204

Nguồn triển khai: `services/merch/prisma/schema.prisma` và migration `merch_init`.
Tương ứng architecture-v2 mục 5.7. `organizer_id`, `event_id`, `ticket_class_id`, `order_id` là UUID
tham chiếu logic sang service khác, không FK/JOIN chéo DB.

```mermaid
erDiagram
  categories ||--o{ products : groups
  products ||--o{ skus : variants
  skus ||--|| inventory : stock
  skus ||--o{ stock_reservations : reserved
  skus ||--o{ stock_movements : ledger
  combos ||--o{ combo_items : includes
  skus ||--o{ combo_items : used
  pickups ||--o{ pickup_items : contains
```

| Bảng               | Các trường chính / ràng buộc                                                                                                                |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| categories         | name unique; 3 nhóm tạo sẵn trong migration                                                                                                 |
| products           | organizer_id, event_id, category_id, name, description, image_key, status ACTIVE/INACTIVE, version                                          |
| skus               | product_id, sku_code unique, attributes JSONB (object), price_vnd bigint ≥ 0, version                                                       |
| inventory          | sku_id PK, 0 ≤ reserved ≤ on_hand, low_stock_threshold ≥ 0, version                                                                         |
| stock_reservations | unique (order_id, sku_id), quantity > 0, status RESERVED/COMMITTED/RELEASED, expires_at                                                     |
| stock_movements    | sku_id, delta ≠ 0, reason, ref_id; chỉ INSERT (trigger)                                                                                     |
| combos             | event_id, ticket_class_id, name, discount_pct 1–100                                                                                         |
| combo_items        | PK (combo_id, sku_id), quantity > 0                                                                                                         |
| shipments          | order_id, address_enc (đã mã hóa), tracking_no, status                                                                                      |
| pickups            | order_id unique, user_id, event_id, organizer_id, code unique, status PENDING/PICKED_UP/CANCELLED, picked_up_at, picked_up_by, handover_key |
| pickup_items       | món và số lượng cần đưa của một pickup                                                                                                      |
| refunded_orders    | order_id PK; đơn đã hoàn tiền, để sự kiện thanh toán đến sau không tạo lại mã                                                               |

Bảng kỹ thuật: `outbox_events`, `processed_events`, `idempotency_keys`.

V-204 ghi `products`, `skus`, `inventory`, `stock_movements`. V-305 ghi `stock_reservations`. V-406 ghi `combos`,
`combo_items`. Bảng `shipments` dành cho task sau.
