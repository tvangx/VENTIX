# Tiến độ bộ tài liệu ôn bảo vệ

> Nếu bị ngắt giữa chừng: đọc file này, rồi làm tiếp file đầu tiên chưa có trạng thái "Xong".
> Báo cáo nguồn: `docs/defense-prep/Ventix_BaoCao_DATN.pdf` (101 trang PDF; **số trang in = số trang PDF − 18**).
> Quy ước trích trang trong mọi file: "tr. 41 (PDF 59)".

| File                                 | Trạng thái | Ghi chú                                                                                                               |
| ------------------------------------ | ---------- | --------------------------------------------------------------------------------------------------------------------- |
| _inventory.md                        | Xong       | Phần A (báo cáo) + phần B (code)                                                                                      |
| 01_PHAN_CUA_TOI.md                   | Xong       | Đã kiểm lại số dòng controller; lưu ý: một số số dòng booking do subagent đưa ra bị lệch, phải tự kiểm trước khi dùng |
| 02_NEN_TANG_KIEN_THUC.md             | Xong       |                                                                                                                       |
| 03_BAN_DO_HE_THONG.md                | Xong       | Có phát hiện: KYC ở identity không ai gọi; 5 cụm PG ở prod                                                            |
| 04_NGHIEP_VU_CHUYEN_SAU.md           | Xong       | 28 câu; dòng tiền sơ cấp + bán lại có bút toán                                                                        |
| 05_TRACE_MOT_DON_HANG.md             | Xong       | Luồng chính + 4 biến thể; phát hiện payment chỉ EXPIRED khi bật đối soát                                              |
| 10_REDIS_PHONG_CHO_GIU_GHE.md        | Xong       |                                                                                                                       |
| 11_BOOKING_SAGA_MAY_TRANG_THAI.md    | Xong       |                                                                                                                       |
| 12_OUTBOX_INBOX.md                   | Xong       |                                                                                                                       |
| 13_KAFKA.md                          | Xong       |                                                                                                                       |
| 14_PAYMENT_VNPAY.md                  | Xong       |                                                                                                                       |
| 15_FINANCE.md                        | Xong       |                                                                                                                       |
| 16_KONG.md                           | Xong       |                                                                                                                       |
| 17_OBSERVABILITY.md                  | Xong       |                                                                                                                       |
| 18_AI_GOI_Y_LAI.md                   | Xong       | Công thức (1.4)–(1.9) khớp code; eval khác production 3 điểm; không lọc hết vé                                        |
| 19_AI_RAG_VA_TIM_KIEM_NNTN.md        | Xong       | Bảng 3.4/3.5 khớp eval; eval đo trên kho 17 tài liệu trong khi báo cáo và code có 24; RRF kém hơn vector              |
| 20_PHAN_CUA_SON_CAN_BIET.md          | Xong       | Số dòng đã tự kiểm; finance không nghe ticket.events                                                                  |
| 06_BIEU_DO_ANH_XA_CODE.md            | Xong       | Đã xem 9 ảnh; H2.14, H2.15, H2.20, H3.1 khác code; ảnh giao diện 3.4–3.14 chưa xem                                    |
| 07_MA_TRAN_BAO_CAO_SANG_CODE.md      | Xong       | Phần A–G; cột PL.6 bị lệch khi trích, cần đối chiếu bản in                                                            |
| 08_CHENH_LECH_BAO_CAO_VS_CODE.md     | Xong       | 32 dòng; 5 diff gợi ý; chưa chạy test xác nhận bug                                                                    |
| 30_NGAN_HANG_CAU_HOI.md              | Xong       | 140 câu, nhóm K phản biện 12 câu                                                                                      |
| 31_KICH_BAN_DEMO.md                  | Xong       | 6 demo, 3 script trong scripts/ (chưa chạy)                                                                           |
| 32_CHEAT_SHEET.md                    | Xong       |                                                                                                                       |
| 33_MO_CODE_NHANH.md                  | Xong       | 44 dòng                                                                                                               |
| 00_LO_TRINH_3_NGAY.md                | Xong       |                                                                                                                       |
| 34_BAN_DO_FILE_CODE.md               | Xong       | Bản đồ mọi file của Tuấn, 9 phần, ⭐ file cần mở sẵn                                                                  |
| 35_DOC_CODE_FILE_QUAN_TRONG.md       | Xong       | Giải thích từng file quan trọng theo khối dòng + ví dụ + câu hỏi                                                      |
| 36_KE_BANG_LOI_HE_THONG_NGHIEP_VU.md | Xong       | 10 luồng nghiệp vụ + sơ đồ Mermaid, Q&A kèm trả lời, 13 thiếu sót                                                     |
| 37_AI_KE_BANG_LOI.md                 | Xong       | AI: sơ đồ kiến trúc + 3 luồng, Q&A theo nhóm (dữ liệu, bản quyền, tin cậy, log, thực nghiệm), 9 thiếu sót             |
