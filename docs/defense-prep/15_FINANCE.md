# 15 — finance-service: sổ cái kép, VAT, chi trả, audit chuỗi băm

## Cần biết trước

- [02 nhóm H](02_NEN_TANG_KIEN_THUC.md): bút toán kép (Nợ/Có), tài khoản tài sản / nợ phải trả / doanh thu, VAT đã gồm trong giá.
- [02 nhóm E](02_NEN_TANG_KIEN_THUC.md): hàm băm SHA-256, chuỗi băm.
- [02 nhóm B](02_NEN_TANG_KIEN_THUC.md): trigger, constraint trigger DEFERRABLE, advisory lock.
- File [04](04_NGHIEP_VU_CHUYEN_SAU.md) mục 3–4 (bút toán ví dụ 450.000đ).

**Ba câu tự kiểm:**

1. Vì sao không lưu một cột `balance` cho mỗi BTC rồi cộng/trừ thẳng vào đó?
2. Trigger kiểm tra "Nợ = Có" vì sao phải hoãn tới lúc COMMIT (DEFERRED) mà không kiểm từng dòng INSERT?
3. Sửa một bản ghi ở giữa chuỗi audit thì vì sao bị phát hiện?

## Tóm tắt 30 giây

finance không có endpoint nào ghi tiền trực tiếp từ người dùng. Nó **lắng nghe** mọi topic (group `finance-v1`) và ghi **sổ cái kép**: mỗi nghiệp vụ là một `ledger_transactions` gồm nhiều `ledger_entries`, mỗi dòng chỉ có Nợ hoặc Có. Tổng Nợ = tổng Có được kiểm ở **cả hai lớp**: ứng dụng (`postLedgerTransaction`) và DB (constraint trigger DEFERRABLE chạy lúc COMMIT). Sổ chỉ được ghi thêm: trigger chặn UPDATE/DELETE/TRUNCATE và REVOKE quyền. Doanh thu được ghi nhận lúc **OrderConfirmed**, tách VAT theo loại vé/vật phẩm. Phí nền tảng 5% tính lúc lập payout. Mọi sự kiện `AuditRecorded` được nối vào **chuỗi băm SHA-256** (`hash = sha256(prev_hash + canonical(record))`) và kiểm được bằng `GET /v1/admin/audit/verify`. finance cũng là nơi gom **DLQ** của toàn hệ thống.

## Bản chất

| Phương án ghi tiền                 | Ưu                                                                  | Nhược                                                                               | Ventix   |
| ---------------------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | -------- |
| Cột `balance` cập nhật trực tiếp   | Đơn giản, đọc nhanh                                                 | Không có lịch sử; lỗi cộng trừ thì không truy được; tranh chấp khi UPDATE đồng thời | Không    |
| Bảng giao dịch một dòng (amount ±) | Có lịch sử                                                          | Không bảo đảm tiền "đi đâu"; không cân đối                                          | Không    |
| **Sổ cái kép**                     | Mọi đồng tiền có nguồn và đích; tự kiểm bằng Nợ = Có; chuẩn kế toán | Nhiều dòng hơn; cần hiểu tài khoản                                                  | **Chọn** |

| Phương án chống sửa log                                                       | Ưu                                                         | Nhược                                                    | Ventix                     |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------- | -------------------------------------------------------- | -------------------------- |
| Chỉ phân quyền DB                                                             | Đơn giản                                                   | Người có quyền chủ bảng vẫn sửa được mà không để lại dấu | Có dùng (REVOKE + trigger) |
| **Chuỗi băm**                                                                 | Sửa một dòng làm gãy mọi hash phía sau, nên phát hiện được | Kẻ có toàn quyền có thể tính lại cả chuỗi                | **Có**                     |
| Neo hash ra ngoài (blockchain, WORM storage, gửi hash định kỳ cho bên thứ ba) | Chống được cả việc tính lại toàn chuỗi                     | Thêm hạ tầng                                             | Chưa (hướng phát triển)    |

## Vận dụng trong Ventix

| Khái niệm               | Vị trí code (`services/finance/`)                                                                | Vai trò                                                                                                                                           |
| ----------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mỗi dòng chỉ Nợ hoặc Có | `prisma/migrations/20261110120315_finance_ledger_audit/migration.sql:264`                        | `CHECK (debit_vnd>=0 AND credit_vnd>=0 AND (debit_vnd=0 OR credit_vnd=0))`                                                                        |
| Cân đối lúc COMMIT      | `migration.sql:291-305`                                                                          | `finance_balance()`: `count=0 OR sum(debit−credit)<>0` thì báo lỗi; constraint trigger `DEFERRABLE INITIALLY DEFERRED` trên cả header lẫn entries |
| Niêm phong giao dịch    | `migration.sql:281-289, 311-314`                                                                 | Header ghi `created_xid = pg_current_xact_id()`; entry chỉ được INSERT bởi đúng transaction đã tạo header                                         |
| Chỉ ghi thêm            | `migration.sql:275-280, 315-316`                                                                 | Trigger chặn UPDATE/DELETE/TRUNCATE trên `ledger_entries`, `ledger_transactions`, `audit_logs`                                                    |
| REVOKE                  | `migration.sql:306`                                                                              | `REVOKE UPDATE,DELETE,TRUNCATE ON ledger_entries,audit_logs FROM finance_user`                                                                    |
| Kiểm ở ứng dụng         | `src/modules/ledger/ledger.helper.ts:67-119`                                                     | Bỏ dòng 0đ, chặn dòng vừa Nợ vừa Có, báo lỗi nếu Nợ ≠ Có trước khi INSERT                                                                         |
| Ghi nhận doanh thu      | `src/messaging/finance.handler.ts:115-118, 285-308`                                              | `revenue_records` + Dr PROVIDER_RECEIVABLE / Cr REVENUE_* / Cr VAT_PAYABLE_*                                                                      |
| VAT                     | `src/modules/ledger/vat.ts:3-17`                                                                 | net = gross × 10000 / (10000 + bps), làm tròn half-up; vat = gross − net (BigInt)                                                                 |
| Phí nền tảng            | `src/modules/ledger/fee.ts:18-100`                                                               | 5% trên net; phân bổ theo largest remainder để tổng khớp tuyệt đối                                                                                |
| Hoàn tiền               | `finance.handler.ts:379-396` (đảo bút toán), `:470-500` (clawback sau payout)                    |                                                                                                                                                   |
| Payout BTC              | `src/modules/payouts/payouts.service.ts:540-600` (lập), `:1002-1005` (duyệt), `:1511-1513` (chi) | PENDING_APPROVAL → approve → pay, có `bank_reference`                                                                                             |
| Payout người bán lại    | `src/modules/resale-payouts/resale-payouts.service.ts:164-215`                                   | Ghi sổ khi `ResaleEscrowReleased`; phí 5%                                                                                                         |
| Settlement VNPay        | `src/modules/treasury/treasury.service.ts:582-641`                                               | Admin nhập tay; Dr PLATFORM_CASH + PAYMENT_GATEWAY_FEE_EXPENSE / Cr PROVIDER_RECEIVABLE                                                           |
| Audit chuỗi băm         | `src/modules/audit/canonical.ts:3-27`; `audit.service.ts:26-72`                                  | `pg_advisory_xact_lock(402,1)` cho toàn chuỗi → đọc tip → `chainHash(prev, record)`                                                               |
| Kiểm chuỗi              | `audit.service.ts:74-100`; `src/modules/finance.controller.ts:87`                                | Duyệt từ GENESIS (`"0"×64`); trả `first_broken_id`                                                                                                |
| Thống kê BTC            | `finance.controller.ts:49-70`                                                                    | stats, daily-sales, orders; dùng `assertSameOrganizer`                                                                                            |
| DLQ                     | `src/messaging/finance-worker.ts:97-117`; `src/modules/dlq/dlq.service.ts`                       | Gom, xem, phát lại, bỏ qua                                                                                                                        |
| Hóa đơn điện tử         | `src/modules/invoices/invoice-adapter.ts:12-17`                                                  | Chỉ có `MockAdapter`                                                                                                                              |

### Danh sách tài khoản dùng trong code (đã grep `account: "`)

PROVIDER_RECEIVABLE (phải thu từ cổng), PLATFORM_CASH (tiền mặt nền tảng), REVENUE_TICKET, REVENUE_MERCH, VAT_PAYABLE_TICKET, VAT_PAYABLE_MERCH, PLATFORM_FEE_REVENUE, ORGANIZER_PAYABLE (nợ BTC), ORGANIZER_CLAWBACK (BTC nợ lại), SELLER_PAYABLE (nợ người bán lại), PAYMENT_GATEWAY_FEE_EXPENSE.

```mermaid
flowchart TD
  OC[OrderConfirmed 450.000] -->|Dr 450.000| PR[PROVIDER_RECEIVABLE]
  OC -->|Cr 272.727| RT[REVENUE_TICKET]
  OC -->|Cr 27.273| VT[VAT_PAYABLE_TICKET]
  OC -->|Cr 136.364| RM[REVENUE_MERCH]
  OC -->|Cr 13.636| VM[VAT_PAYABLE_MERCH]
  ST[Settlement VNPay] -->|Dr| PC[PLATFORM_CASH]
  ST -->|Dr phí cổng| GF[PAYMENT_GATEWAY_FEE_EXPENSE]
  ST -->|Cr| PR
  PA[Payout approve] -->|Dr 409.091| RT & RM
  PA -->|Cr 20.455| PF[PLATFORM_FEE_REVENUE]
  PA -->|Cr 388.636| OP[ORGANIZER_PAYABLE]
  PP[Payout pay] -->|Dr| OP
  PP -->|Cr| PC
```

## Hoạt động thế nào: vì sao trigger phải DEFERRED

Một bút toán gồm nhiều INSERT: header trước, rồi từng entry. Sau INSERT entry thứ nhất (Dr 450.000) thì Nợ ≠ Có, đó là trạng thái **tạm thời hợp lệ**. Nếu trigger chạy sau mỗi dòng thì INSERT thứ nhất đã bị từ chối. `DEFERRABLE INITIALLY DEFERRED` hoãn việc kiểm tra tới lúc COMMIT, khi mọi dòng đã vào đủ. Lớp ứng dụng (`ledger.helper.ts`) kiểm trước để báo lỗi rõ ràng; lớp DB là lưới an toàn khi có code khác ghi thẳng.

**Vì sao cần `created_xid`?** Chặn trường hợp một transaction sau INSERT thêm entry vào bút toán đã COMMIT. Cách đó vẫn có thể giữ Nợ = Có nhưng làm thay đổi bút toán cũ.

## Hoạt động thế nào: chuỗi audit

Trích `services/finance/src/modules/audit/audit.service.ts:26-71` (rút gọn):

```ts
async append(exec, message) {
  await exec.query("SELECT pg_advisory_xact_lock(402, 1)");     // một khóa cho cả chuỗi: thứ tự id = thứ tự commit
  if ((await exec.query("SELECT id FROM audit_logs WHERE message_id=$1", [message.message_id])).length) return; // idempotent
  const [tip] = await exec.query("SELECT hash FROM audit_logs ORDER BY id DESC LIMIT 1");
  const record = { id, message_id, actor_id, action, resource_type, resource_id, before_state, after_state, created_at };
  const previous = tip?.hash ?? GENESIS;                            // "000…0" (64 ký tự)
  await exec.query("INSERT INTO audit_logs (…, record, prev_hash, hash, …)", [ …, previous, chainHash(previous, record), … ]);
}
```

`canonical()` sắp key theo thứ tự và bỏ `undefined` (`canonical.ts:3-16`). Hai máy serialize cùng một object thì ra cùng một chuỗi, nên hash ổn định.

Sửa `after_state` của dòng 57 thì `chainHash(prev_57, record_57)` không còn bằng `hash_57` nữa, và `verify` trả `{ok:false, first_broken_id:"57"}`. Nếu kẻ sửa tính lại `hash_57` thì `prev_hash_58 ≠ hash_57` mới, nên chuỗi vẫn gãy ở dòng 58. Muốn che giấu thì phải tính lại **toàn bộ** chuỗi từ dòng 57 trở đi.

## Liên hệ báo cáo

| Báo cáo                                                                                           | Vị trí                   | Code                                                                             | Khớp?         |
| ------------------------------------------------------------------------------------------------- | ------------------------ | -------------------------------------------------------------------------------- | ------------- |
| Sổ cái và nhật ký kiểm toán chỉ ghi thêm, liên kết bằng chuỗi băm (Nghị định 70/2025)             | Bảng 1.3, tr. 9 (PDF 27) | Trigger + REVOKE + chuỗi băm                                                     | ✅            |
| Tách doanh thu vé/vật phẩm vì thuế suất khác nhau                                                 | Bảng 1.3                 | Có tách; nhưng **cả hai cấu hình đều 10%** (`services/finance/.env.example:7-8`) | ⚠️            |
| Hóa đơn điện tử là hướng phát triển; FR-FIN-005/006 "Chưa"                                        | Bảng 1.3; PL.6           | Chỉ có MockAdapter                                                               | ✅ trung thực |
| FR-FIN-001..004 "Có"                                                                              | PL.6                     | Có endpoint và logic                                                             | ✅            |
| Bảng 2.19 dòng audit                                                                              | tr. 48 (PDF 66)          | Khớp                                                                             | ✅            |
| Bảng 2.12: finance_db gồm ledger_entries, revenue_records, payouts, audit_logs, event_sales_stats | tr. 45 (PDF 63)          | Có (cùng 24 bảng khác)                                                           | ✅            |

## Kịch bản lỗi

| #   | Tình huống                                                     | Kết quả                                                                                                                                                     |
| --- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Bug code ghi Nợ 450.000 / Có 449.999                           | `ledger.helper.ts:91-94` ném lỗi. Nếu lọt qua thì trigger chặn lúc COMMIT. Message thử lại rồi vào DLQ                                                      |
| 2   | Admin chạy `UPDATE ledger_entries`                             | Trigger `finance_append_only` ném lỗi "append-only table"                                                                                                   |
| 3   | OrderConfirmed giao lại                                        | Inbox; ngoài ra có `pg_advisory_xact_lock(hashtextextended(order_id,402))` để xếp tuần tự confirm và refund của cùng một đơn (`finance.handler.ts:113-116`) |
| 4   | RefundCompleted đến trước OrderConfirmed (hai topic khác nhau) | Lưu `pending_refunds`, áp dụng sau khi confirm (`finance.handler.ts:117-118` đọc pending)                                                                   |
| 5   | Hoàn tiền sau khi BTC đã được chi trả                          | Clawback; trừ vào payout sau theo FIFO                                                                                                                      |
| 6   | AuditRecorded giao lại                                         | Kiểm tra `message_id` trùng thì bỏ qua (`audit.service.ts:29-32`)                                                                                           |
| 7   | Hai AuditRecorded cùng lúc                                     | Advisory lock toàn cục xếp tuần tự, chuỗi không bị rẽ nhánh                                                                                                 |

## Cấu hình và con số

| Tham số                          | Giá trị                          | Nguồn                                            |
| -------------------------------- | -------------------------------- | ------------------------------------------------ |
| VAT_RATE_TICKET / VAT_RATE_MERCH | 0.10 / 0.10 (giả định)           | `services/finance/.env.example:7-8`              |
| PRICES_INCLUDE_VAT               | true                             | `.env.example:10`                                |
| PLATFORM_FEE_RATE                | 0.05                             | `src/config/env.schema.ts:36`; `.env.example:12` |
| RESALE_PLATFORM_FEE_RATE         | 0.05                             | `env.schema.ts:38`                               |
| Độ chính xác tỷ lệ               | 4 chữ số thập phân (basis point) | `fee.ts:5-16`                                    |
| Kiểu tiền                        | BigInt / bigint, VND nguyên      | `vat.ts`, `fee.ts`                               |

## Giới hạn

1. **Chuỗi băm không được neo ra ngoài**: người có toàn quyền DB có thể tính lại cả chuỗi.
2. **REVOKE không chặn được chủ bảng**: chủ bảng có thể tự GRANT lại hoặc DROP trigger. Trigger và REVOKE chống _sai sót_, không chống _người có quyền quản trị_.
3. Khóa audit toàn cục (402,1) nên mọi audit ghi tuần tự. Ổn với lưu lượng audit thấp.
4. `verify` đọc **toàn bộ** bảng vào bộ nhớ (`audit.service.ts:75`). Bảng lớn thì nên kiểm theo đoạn và lưu checkpoint.
5. Hóa đơn điện tử chỉ là mock; VAT là giả định.
6. Đối soát tiền về từ VNPay là nhập settlement tay; payout không có lịch tự động.
7. 4 service (finance, merch, notification, resale) dùng metric HTTP khác tên và không nằm trong targets của Prometheus (file 17).

## Câu hỏi

**Cơ bản**

1. ⭐ Sổ cái kép là gì, vì sao dùng? → Bản chất + ví dụ 450.000đ.
2. ⭐ Doanh thu ghi lúc nào? → OrderConfirmed; lý do ở file 04.
3. Phí nền tảng tính thế nào? → 5% trên net, làm tròn half-up, phân bổ largest remainder.
4. Audit log chống sửa thế nào? → Trigger + REVOKE + chuỗi băm.

**Đào sâu** 5. ⭐ Vì sao trigger phải DEFERRABLE? → Mục "Hoạt động thế nào". 6. Vì sao dùng BigInt cho tiền? → `number` của JS chính xác tới 2^53 ≈ 9×10^15. Đủ cho VND nhưng phép nhân với tỷ lệ có thể vượt; BigInt tránh hoàn toàn lỗi số thực. 7. Largest remainder để làm gì? → Làm tròn từng dòng rồi cộng lại có thể lệch 1–2đ so với tổng. Phương pháp này chia phần dư để tổng khớp đúng từng đồng. 8. Hoàn tiền sau payout? → Clawback. 9. Vì sao phải canonical JSON? → Thứ tự key khác thì hash khác.

**Bẫy** 10. ⭐ "Admin DB sửa được audit không?" → Sửa _được_ nếu có quyền chủ bảng, nhưng **phát hiện được** qua verify, trừ khi tính lại cả chuỗi. Hướng phát triển: neo hash định kỳ ra ngoài. 11. "VAT vật phẩm 10% có đúng luật không?" → Là tham số cấu hình; nhóm không khẳng định thuế suất pháp lý, kế toán sẽ cấu hình. 12. "Có xuất hóa đơn điện tử thật không?" → Không; báo cáo đã ghi "Chưa". 13. "Tiền thật nằm ở đâu?" → Ở tài khoản merchant VNPay rồi tài khoản ngân hàng của nền tảng. Sổ cái chỉ phản ánh. PROVIDER_RECEIVABLE là khoản VNPay còn nợ cho tới khi settlement.

## Tự kiểm tra

- [ ] Viết ra các bút toán cho đơn 450.000đ từ lúc xác nhận tới lúc chi trả cho BTC.
- [ ] Giải thích 3 lớp bảo vệ sổ cái (CHECK, trigger cân đối DEFERRED, append-only + `created_xid`).
- [ ] Mô phỏng tay việc sửa một dòng audit và chỉ ra `verify` phát hiện ở đâu.
