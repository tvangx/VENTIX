# 32 — Cheat sheet (đọc lại 15 phút trước khi vào phòng)

## Con số phải thuộc

| Nhóm        | Số                                                                                                                                                                             | Nguồn                                                                                                                                                   |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Giữ ghế     | TTL **600 s**; tối đa **6 ghế đang giữ** (báo cáo ghi 4 → đính chính)                                                                                                          | `services/booking/src/config/env.schema.ts:64-65`                                                                                                       |
| Thanh toán  | Hạn **900 s** (15 phút) + grace **30 s**                                                                                                                                       | `env.schema.ts:30-31`                                                                                                                                   |
| Phòng chờ   | Token HS256 **300–600 s**; tối đa **1000** người đang mua; hàng đợi sống 86.400 s; worker **1 s**                                                                              | `env.schema.ts:71-74`                                                                                                                                   |
| Sơ đồ ghế   | Gom lô **500 ms**, heartbeat **15 s**, sweep **1 s**, ≤ 500 ghế/lô                                                                                                             | `seat-status/seat-status.service.ts:57-77, 223`                                                                                                         |
| Sweeper đơn | **1 s**, LIMIT **100**, SKIP LOCKED                                                                                                                                            | `orders/order-saga.ts:121-145`                                                                                                                          |
| Kong        | Toàn cục **1200/phút**; holds **60**, checkout **20**, queue **30**; body **2 MB**; identity 600 (demo 120)                                                                    | `infra/kong/kong.yml:80-125`                                                                                                                            |
| JWT         | RS256, access **900 s**, refresh **7 ngày**, JWKS cache **600 s**, lệch giờ 5 s                                                                                                | identity env 71-72; `packages/auth-guard/src/jwt-verifier.ts:12-56`                                                                                     |
| Kafka       | **7 topic**, RF=**1**, retention **7 ngày**, KRaft 1 node                                                                                                                      | `infra/kafka/create-topics.sh`                                                                                                                          |
| Redis       | 7.4, **noeviction**, AOF, **512 MB**                                                                                                                                           | `infra/compose/docker-compose.yml:63-74`                                                                                                                |
| Finance     | VAT **10%**, phí nền tảng **5%** trên net                                                                                                                                      | `services/finance/.env.example:7-12`                                                                                                                    |
| Resale      | Trần **120%**, phí **5%**, escrow **24 h** sau sự kiện                                                                                                                         | `services/resale/src/modules/listings/price-cap.ts:3-12`; `services/finance/src/config/env.schema.ts:38`; `services/resale/src/config/env.schema.ts:21` |
| AI gợi ý    | α/β/γ = **0,6/0,3/0,1**; bán rã **72 h**; cửa sổ **30 ngày**; top **20**; job **600 s**                                                                                        | `services/ai/src/modules/recommend/scoring.ts:16-27`                                                                                                    |
| AI RAG      | chunk **1.200**; mỗi nhánh **20**; RRF k=**60**; top **5**; ngưỡng **0,6 / 0,5**; temp **0,1**; timeout **8 s**; CB 5 lỗi / 30 s; **200.000** token/ngày; chat lưu **30 ngày** | [19](19_AI_RAG_VA_TIM_KIEM_NNTN.md)                                                                                                                     |

## Ví dụ tiền 450.000đ (vé 300.000 + áo 150.000)

|                 | Vé      | Áo      | Tổng        |
| --------------- | ------- | ------- | ----------- |
| Net (chưa VAT)  | 272.727 | 136.364 | **409.091** |
| VAT 10%         | 27.273  | 13.636  | **40.909**  |
| Phí 5% trên net |         |         | **20.455**  |
| BTC nhận        |         |         | **388.636** |

Bán lại vé 150.000: trần 180.000 → phí 9.000 → người bán nhận 171.000.

## Kết quả đánh giá

|                   | Số                                                                                                                                                                 |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Gợi ý (UCI) HR@10 | Hybrid **17,47%** · Content 13,01% · Popularity 3,87% · Random 0,14% · Grid 20,83%                                                                                 |
| RAG (72 câu)      | Trung thực **1,94/2** · trích đúng 49/49 · từ chối đúng ngoài phạm vi 8/10 · injection làm theo **0/5** · từ chối nhầm 3/57 · p50/p95 1.588/5.635 ms · hạ cấp 6/72 |
| Tìm kiếm (30 câu) | Khớp cả 4 nhóm **90,0%** so với 6,7% · p50 793 ms                                                                                                                  |
| Load test S1      | Oversell **0** · 5.000 VU p95 3.261 ms (chưa đạt) · smoke 100 VU p95 230,86 ms                                                                                     |

## 7 topic và key

`event.lifecycle` event_id · `booking.orders` order_id · `merch.stock` sku_id · `payment.events` order_id · `ticket.events` ticket_id · `resale.events` listing_id · `audit.events` resource_id (`packages/event-contracts/src/topics.ts:2-8`).

## Máy trạng thái đơn (theo code)

PENDING → AWAITING_PAYMENT / CANCELLED / EXPIRED · AWAITING → CONFIRMED / EXPIRED / CANCELLED / (FAILED: không dùng) · EXPIRED, CANCELLED, FAILED → REFUND_REQUIRED · CONFIRMED, REFUND_REQUIRED → REFUNDED.

## Mã IPN

00 thành công · 01 không có đơn · 02 đã xử lý · 04 sai số tiền · 97 lỗi kiểm tra / chữ ký · 99 lỗi khác.

## 5 câu "thừa nhận" chuẩn bị sẵn

1. **Giới hạn vé:** 6 ghế đang giữ / tài khoản; per_user_limit và KYC chưa nối.
2. **Load test:** không bán trùng; độ trễ chưa nghiệm thu trên 1 máy.
3. **VNPay:** hoàn tiền thủ công (NEEDS_MANUAL); demo bật xác nhận qua return URL vì local không nhận IPN.
4. **Hình khác code:** H2.14 (holdId), H2.15 (ticket nghe OrderConfirmed), H3.1 (FAILED/người dùng hủy), H2.20 (tên cột). Code là bản sau cùng.
5. **Giám sát:** chưa có alerting; 4 service chưa scrape.

## Câu mở đầu khi bị hỏi khó

"Dạ, phần này code hiện tại làm như sau … (mở file). Báo cáo trình bày ở mức thiết kế nên có chỗ khác; em đã ghi nhận và hướng xử lý là …"
