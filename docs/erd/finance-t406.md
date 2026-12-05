# Finance DB — T-406 (Tài khoản nhận tiền, đối soát quỹ sàn, Payout & Clawback)

Mở rộng [ERD T-402](finance-t402.md) và [ADR-0022](../adr/0022-finance-payout-settlement-accounts.md). Không sửa migration cũ, không thêm FK/JOIN chéo DB và không thay đổi `packages/event-contracts`.

```mermaid
erDiagram
  platform_settlement_accounts ||--o{ provider_settlements : receives
  organizer_payout_accounts ||--o{ payouts : "bank_account_id (SET NULL)"
  payouts ||--|{ payout_items : allocates
  payouts ||--o{ revenue_records : settles
  payouts ||--o{ organizer_clawbacks : "late refund after PAID"
  payouts ||--o{ clawback_settlements : offsets
  organizer_clawbacks ||--o{ clawback_settlements : settled_by

  organizer_payout_accounts {
    uuid id PK
    uuid organizer_id
    uuid event_id "NULL = default; NOT NULL = override"
    text bank_code
    text bank_name
    text account_holder_name
    bytea account_number_enc "AES-256-GCM"
    text account_number_masked
    text key_id
    int version
  }
  platform_settlement_accounts {
    uuid id PK
    boolean is_active "partial unique WHERE is_active"
    text bank_code
    text bank_name
    bytea account_number_enc "AES-256-GCM"
    text account_number_masked
    text gateway_provider "VNPAY MOMO MOCK"
    text gateway_merchant_label
  }
  provider_settlements {
    uuid id PK
    text provider
    uuid platform_account_id FK
    bigint amount_vnd
    text bank_reference "UK with provider"
    timestamptz period_end
  }
  payouts {
    uuid id PK
    uuid organizer_id
    uuid event_id "partial unique while active"
    text status "PENDING_APPROVAL APPROVED ON_HOLD PAID REJECTED CANCELLED"
    boolean ledger_accrued
    bigint gross_vnd
    bigint vat_vnd
    bigint net_vnd
    decimal platform_fee_rate
    bigint platform_fee_vnd
    bigint organizer_share_vnd
    bigint clawback_deducted_vnd
    bigint payout_amount_vnd
    bytea bank_account_number_enc "snapshot"
    text bank_reference UK
    text transfer_mode "MANUAL_BANK DEMO_SIMULATED"
    int version
  }
  payout_items {
    uuid id PK
    uuid payout_id FK
    uuid revenue_record_id FK
    uuid order_id
    text category
    bigint net_vnd
    bigint platform_fee_vnd
    bigint organizer_share_vnd
  }
  organizer_clawbacks {
    uuid id PK
    uuid organizer_id
    uuid event_id
    uuid order_id UK
    uuid payout_id FK
    bigint amount_vnd
    bigint settled_vnd
    bigint reserved_vnd
    bigint platform_fee_reversed_vnd
    text status "OPEN PARTIALLY_SETTLED SETTLED"
    int version
  }
  clawback_settlements {
    uuid id PK
    uuid clawback_id FK
    text source "PAYOUT_OFFSET MANUAL_TRANSFER"
    text status "RESERVED APPLIED RELEASED"
    uuid payout_id FK
    bigint amount_vnd
    text bank_reference
  }
```

## Luồng bút toán kép (Double-Entry Ledger)

```mermaid
sequenceDiagram
  participant K as Kafka
  participant F as finance-service
  participant A as Admin
  participant O as Organizer

  K->>F: OrderConfirmed (gross = net + vat)
  Note over F: SALE: Dr PROVIDER_RECEIVABLE / Cr REVENUE_*, VAT_PAYABLE_*

  A->>F: POST /v1/admin/finance/settlements
  Note over F: PROVIDER_SETTLEMENT: Dr PLATFORM_CASH / Cr PROVIDER_RECEIVABLE

  O->>F: POST /v1/organizer/events/:id/payouts
  Note over F: Payout PENDING_APPROVAL (snapshot TK, giữ chỗ clawback FIFO)

  A->>F: POST /v1/admin/payouts/:id/approve
  Note over F: PAYOUT_ACCRUAL: Dr REVENUE_* / Cr PLATFORM_FEE_REVENUE, ORGANIZER_PAYABLE

  A->>F: GET /v1/admin/payouts/:id/bank-details
  Note over F: Giải mã AES-256-GCM + Outbox AuditRecorded (PAYOUT_BANK_DETAILS_VIEWED)

  A->>F: POST /v1/admin/payouts/:id/pay
  Note over F: Kiểm PLATFORM_CASH >= payout_amount_vnd<br/>PAYOUT_DISBURSED: Dr ORGANIZER_PAYABLE / Cr ORGANIZER_CLAWBACK, PLATFORM_CASH

  opt RefundCompleted đến sau PAID
    K->>F: RefundCompleted
    Note over F: REFUND chuẩn + CLAWBACK: Dr PLATFORM_FEE_REVENUE, ORGANIZER_CLAWBACK / Cr REVENUE_*
  end
```
