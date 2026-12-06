# Resale — S-304 và S-404

```mermaid
erDiagram
  LISTINGS {
    uuid id PK
    uuid ticket_id "ref ticket_db"
    uuid seller_id "ref identity_db"
    uuid event_id "ref event_db"
    uuid organizer_id "optional snapshot"
    bigint original_price_vnd
    bigint ask_price_vnd
    int max_percent
    text status
    int version
  }
  LISTING_OPERATIONS {
    uuid id PK
    uuid seller_id
    text scope
    uuid request_key
    text fingerprint
    text kind
    text state
    uuid listing_id "stable reference"
    uuid ticket_id
    jsonb response
    text failure_code
    timestamptz next_attempt_at
    int version
  }
  RESALE_TICKET_INVALIDATIONS {
    uuid id PK "ticket reference"
    text status
    int version
  }
  PRICE_CAP_RULES {
    uuid id PK
    uuid event_id
    int max_percent
  }
```

Mỗi bảng có created_at/updated_at theo migration. Unique ACTIVE ticket trong listings, unique seller/scope/request_key và unique ticket đang PENDING/FROZEN/RELEASING trong listing_operations. Các ID ngoài DB giữ dạng reference. Snapshot organizer nullable để hỗ trợ listing S-304 đã có.

Ticket DB giữ ticket_freezes với ID bằng listing ID, FK nội bộ ticket_id, snapshot seller/event/organizer/giá, trạng thái FROZEN/RELEASED và version. Partial unique một binding FROZEN mỗi ticket. Chi tiết phục hồi ở ADR-0016.

## Mua và escrow — S-405

```mermaid
erDiagram
  LISTINGS ||--o{ RESALE_ORDERS : "listing_id"
  RESALE_ORDERS ||--o| ESCROW_HOLDS : "resale_order_id"
  RESALE_ORDERS {
    uuid id PK
    uuid listing_id FK
    uuid ticket_id "ref ticket_db"
    uuid seller_id
    uuid buyer_id
    bigint amount_vnd "giá listing lúc tạo đơn"
    text status "AWAITING_PAYMENT|PAID|COMPLETED|EXPIRED|REFUND_REQUIRED"
    uuid request_key "unique cùng buyer_id"
    uuid payment_id "ref payment_db, unique"
    text failure_code
    timestamptz expires_at
    int version
  }
  ESCROW_HOLDS {
    uuid id PK
    uuid resale_order_id FK "unique"
    uuid payment_id "unique"
    bigint amount_vnd
    text status "HELD|RELEASED|REFUNDED"
    int version
  }
```

`listings` có thêm snapshot `item_type`, `ref_id`, `seat_id` lấy từ Ticket lúc niêm yết. Partial unique `uq_resale_order_live_listing` cho phép một đơn AWAITING_PAYMENT/PAID/COMPLETED mỗi listing. `escrow_holds` do S-405 tạo ở trạng thái HELD; S-501 chuyển RELEASED/REFUNDED.

## Giải ngân và khiếu nại — S-501

`resale_events` giữ `end_at`, `cancelled`, `event_version` từ `event.lifecycle`. `escrow_holds` thêm `buyer_checked_in_at`, `disputed`, `released_at`, `release_reason` (BUYER_CHECKED_IN, EVENT_ENDED, ADMIN) và CHECK không có escrow vừa RELEASED vừa disputed. `resale_disputes`: partial unique một khiếu nại OPEN mỗi đơn, unique `(opened_by, request_key)`, `decision` hiện chỉ RELEASE.
