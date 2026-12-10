# Dữ liệu của ai-service

Các file trong thư mục này dùng cho demo và cho đánh giá offline (AI-03, AI-04). Đây **không** phải dữ liệu người dùng thật. Báo cáo không được trình bày dữ liệu tổng hợp như dữ liệu thật (AI_PLAN §7, §10).

| File                  | Nguồn                                                                                                                                | Giấy phép                                                                                   | Nhãn                                                                          | Cách tạo lại                                                                    |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `artists.json`        | [Wikidata](https://www.wikidata.org/): nghệ sĩ hoặc nhóm nhạc Việt Nam có thể loại (P136). Lấy ngày 2026-12-10, 300 nghệ sĩ          | CC0 1.0                                                                                     | Dữ liệu thật về nghệ sĩ và thể loại; `source=wikidata`                        | `node services/ai/scripts/fetch-artists.mjs > services/ai/data/artists.json`    |
| `personas.jsonl`      | [nvidia/Nemotron-Personas-Vietnam](https://huggingface.co/datasets/nvidia/Nemotron-Personas-Vietnam), 500 dòng, chỉ người từ 18 tuổi | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Ghi công: NVIDIA Corporation     | `synthetic=true`, `seed=20261210` trên từng dòng                              | `node services/ai/scripts/fetch-personas.mjs > services/ai/data/personas.jsonl` |
| `seeded-events.jsonl` | Do `seed-catalog.mjs` tạo qua API organizer của event-service (ghép nghệ sĩ × venue). Chưa có trong repo                             | Của nhóm. Tên nghệ sĩ và thể loại lấy từ Wikidata (CC0); venue lấy từ catalog của organizer | `synthetic=true`, `seed=20261211`; mô tả sự kiện có dòng `[Dữ liệu tổng hợp]` | Xem phần đầu file `services/ai/scripts/seed-catalog.mjs`                        |

## Ghi chú

- `personas.jsonl` chỉ giữ các trường cần cho việc sinh sở thích: tuổi, giới tính, vùng, nghề và mô tả nghệ thuật/sở thích. Persona là nhân vật hư cấu do mô hình sinh ra, không ứng với người thật.
- Sự kiện seed dùng tên nghệ sĩ thật, nhưng **bản thân sự kiện là giả lập**: ngày, giá và địa điểm được ghép ngẫu nhiên theo seed. ai-service nhận dòng `[Dữ liệu tổng hợp]` trong mô tả để đặt `items.synthetic=true`, và bỏ dòng này khỏi `items.content`.
- Các script cần mạng và chỉ chạy tay. Không script nào chạy lúc build, test hay CI.
- Thể loại của Wikidata có nhiều nhãn chi tiết (ví dụ "nhạc pop", "V-pop", "nhạc trẻ"). Việc gom chúng về khoảng 8 thể loại của nền tảng thuộc AI-03 (bảng `categories.wikidata_ids`).
