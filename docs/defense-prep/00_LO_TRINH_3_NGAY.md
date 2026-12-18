# 00 — Lộ trình ôn 3 ngày

> Bắt đầu ở đây. Mỗi buổi khoảng 3–4 giờ. Cuối mỗi buổi có **bài tự kiểm**: chưa đạt thì đọc lại trước khi sang buổi sau.
> Nguyên tắc: **nền trước, sâu sau; nói thành tiếng; vẽ lại bằng tay**.

## Bản đồ bộ tài liệu

| Nhóm       | File                                                                                                                                                                                                                                                                                                                                                         | Khi nào dùng                                               |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| Định hướng | [01](01_PHAN_CUA_TOI.md) phần của tôi · [03](03_BAN_DO_HE_THONG.md) bản đồ hệ thống                                                                                                                                                                                                                                                                          | Đọc đầu tiên                                               |
| Nền tảng   | [02](02_NEN_TANG_KIEN_THUC.md) kiến thức nền                                                                                                                                                                                                                                                                                                                 | Tra khi gặp thuật ngữ lạ                                   |
| Nghiệp vụ  | [04](04_NGHIEP_VU_CHUYEN_SAU.md) nghiệp vụ · [05](05_TRACE_MOT_DON_HANG.md) trace một đơn                                                                                                                                                                                                                                                                    | Câu hỏi "tiền đi đâu", "đơn đi qua đâu"                    |
| Chuyên sâu | [10](10_REDIS_PHONG_CHO_GIU_GHE.md) Redis · [11](11_BOOKING_SAGA_MAY_TRANG_THAI.md) Saga · [12](12_OUTBOX_INBOX.md) Outbox · [13](13_KAFKA.md) Kafka · [14](14_PAYMENT_VNPAY.md) VNPay · [15](15_FINANCE.md) Finance · [16](16_KONG.md) Kong · [17](17_OBSERVABILITY.md) Giám sát · [18](18_AI_GOI_Y_LAI.md) Gợi ý · [19](19_AI_RAG_VA_TIM_KIEM_NNTN.md) RAG | Mỗi file đọc theo khuôn: tóm tắt → cơ chế → code → câu hỏi |
| Phần Sơn   | [20](20_PHAN_CUA_SON_CAN_BIET.md)                                                                                                                                                                                                                                                                                                                            | Câu hỏi chéo                                               |
| Đối chiếu  | [06](06_BIEU_DO_ANH_XA_CODE.md) biểu đồ · [07](07_MA_TRAN_BAO_CAO_SANG_CODE.md) ma trận · [08](08_CHENH_LECH_BAO_CAO_VS_CODE.md) chênh lệch/bug                                                                                                                                                                                                              | Chuẩn bị câu trả lời khi hình khác code                    |
| Luyện tập  | [30](30_NGAN_HANG_CAU_HOI.md) 140 câu · [31](31_KICH_BAN_DEMO.md) demo · [32](32_CHEAT_SHEET.md) cheat sheet · [33](33_MO_CODE_NHANH.md) mở code                                                                                                                                                                                                             | Ngày 3                                                     |

## Ngày 1 — Nền tảng và đường nóng

**Sáng (nắm toàn cảnh)**

- [01](01_PHAN_CUA_TOI.md) → [03](03_BAN_DO_HE_THONG.md): thuộc 10 service, 7 topic, cổng, ai làm gì.
- [02](02_NEN_TANG_KIEN_THUC.md): đọc lướt; đánh dấu phần chưa chắc (transaction/isolation, idempotency, Saga, Kafka partition, JWT).
- **Tự kiểm:** vẽ H2.22 trên giấy trong 3 phút, kể đủ 10 service.

**Chiều (phòng chờ + giữ ghế)**

- [10](10_REDIS_PHONG_CHO_GIU_GHE.md): đọc `hold_seats.lua` từng dòng trong IDE.
- [06](06_BIEU_DO_ANH_XA_CODE.md) mục H1.2, H1.7, H2.14.
- **Tự kiểm:** giải thích H1.7 với tên key thật; vẽ H2.14 bản theo code; trả lời câu 16–30 của [30](30_NGAN_HANG_CAU_HOI.md).

**Tối (Saga)**

- [11](11_BOOKING_SAGA_MAY_TRANG_THAI.md) + [05](05_TRACE_MOT_DON_HANG.md) (luồng chính + biến thể A, B, C, D).
- **Tự kiểm:** vẽ máy trạng thái theo code và nói 3 chỗ khác H3.1; kể 8 bước trace đơn 450.000đ không nhìn tài liệu.

## Ngày 2 — Tin cậy, tiền, giám sát, AI

**Sáng (Outbox/Inbox, Kafka, VNPay)**

- [12](12_OUTBOX_INBOX.md), [13](13_KAFKA.md), [14](14_PAYMENT_VNPAY.md).
- **Tự kiểm:** giải thích "IPN gửi 2 lần" qua 4 lớp; "relay chết giữa chừng"; vẽ H1.3; câu 46–75.

**Chiều (Finance, Kong, Giám sát)**

- [04](04_NGHIEP_VU_CHUYEN_SAU.md) (tính tay ví dụ 450.000đ), [15](15_FINANCE.md), [16](16_KONG.md), [17](17_OBSERVABILITY.md).
- **Tự kiểm:** tính lại 409.091 / 40.909 / 20.455 / 388.636 bằng tay; giải thích trigger DEFERRABLE; câu 76–105.

**Tối (AI + phần Sơn)**

- [18](18_AI_GOI_Y_LAI.md), [19](19_AI_RAG_VA_TIM_KIEM_NNTN.md), [20](20_PHAN_CUA_SON_CAN_BIET.md).
- **Tự kiểm:** viết lại công thức (1.4)–(1.10); thuộc Bảng 3.3–3.5; câu 106–125.

## Ngày 3 — Đối chiếu, phản biện, demo

**Sáng (chỗ yếu)**

- [08](08_CHENH_LECH_BAO_CAO_VS_CODE.md) toàn bộ, nhất là 7 dòng mức **Cao/TB** đầu. Với mỗi dòng, **nói thành tiếng** câu trả lời trong cột cuối.
- [07](07_MA_TRAN_BAO_CAO_SANG_CODE.md): lướt các dòng ⚠️/❌.
- **Quyết định (Tuấn):** có sửa bug C1/C2 trước khi chốt code không? (Nếu sửa thì làm theo quy trình PR của AGENTS.md; nếu không thì chuẩn bị câu trả lời.) Có đính chính "4 ghế" và "IPN căn cứ duy nhất" trong slide không?

**Chiều (demo)**

- [31](31_KICH_BAN_DEMO.md): chạy đủ 6 demo một lần trên máy bảo vệ; ghi thời gian; chụp ảnh và quay màn hình dự phòng.
- Mở sẵn các file trong [33](33_MO_CODE_NHANH.md); tập Ctrl+P → Ctrl+G.
- **Tự kiểm:** demo rút gọn 5–7 phút không vấp.

**Tối (hội đồng giả)**

- Nhờ Sơn/Vũ hỏi ngẫu nhiên 30 câu ⭐ của [30](30_NGAN_HANG_CAU_HOI.md), đặc biệt nhóm K (phản biện).
- Đọc [32](32_CHEAT_SHEET.md) lần cuối; ngủ sớm.

## Sáng ngày bảo vệ

- 15 phút: [32](32_CHEAT_SHEET.md).
- Kiểm `make ps`, `.env` (`LLM_PROVIDER`, `DEMO_TOOLS_ENABLED`, `PAYMENT_GATEWAY_MODE`), mạng (Gemini).
- Mở sẵn: web, Kafka UI, Grafana, IDE.

## Việc cần Tuấn tự xác minh (tài liệu này chưa làm được)

1. Chạy test để xác nhận bug C1 (`release_seats.lua`) và C2 (sweeper), xem [08](08_CHENH_LECH_BAO_CAO_VS_CODE.md) mục (c).
2. Xem ảnh giao diện H3.4–3.14 trong bản in; xem H2.19, H2.21.
3. Đối chiếu cột "Phạm vi" của PL.5/PL.6 trên **bản in** (văn bản trích bị lệch).
4. Kiểm Loki có thực sự xóa log sau 7 ngày (`retention_enabled`).
5. Chạy thử 6 demo và 3 script trong [scripts/](scripts/).
