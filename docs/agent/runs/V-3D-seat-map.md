# Run report — Sơ đồ chỗ ngồi 3D (Vũ giao trực tiếp, chưa có ID trong STATUS)

- **Ngày:** 2026-12-14 · **Agent:** Claude Code · **Nhánh:** `feat/web-seat-map-3d` (từ `main`) · **PR:** chưa mở, chưa commit theo yêu cầu
- **Trạng thái:** Hoàn thành phần web và hợp đồng layout; chưa chạy với backend thật

## 1. Điều kiện và giả định

- Vũ cho phép sửa phần event-service của Sơn.
- Mô hình **chưa tách khán đài**: một khối, 39 mảnh chia theo ảnh phủ. Cách xử lý: script cắt theo tầng và cung.
- Giấy phép: "Camp Nou Stadium" của farhad.Guli, CC BY 4.0 (tra trên Sketchfab).
- Sự kiện, đội và sân là hư cấu theo quy tắc của bộ seed.

## 2. Đã làm

- Mô hình: 3,1 MB (kèm ảnh phủ) → GLB 112 KB, 72 khán đài có tên, khoảng 2.800 tam giác.
- event-service: `layout.model_3d`, DTO, OpenAPI, lỗi `INVALID_MODEL_3D`.
- Web: trình xem 3D (xoay, phóng to, chạm), tô màu theo hạng vé và ghế trống, bấm khán đài mở 2D, "Xem từ chỗ ngồi", ghi nguồn, tự về 2D khi không có WebGL.
- Trình chỉnh sơ đồ của Organizer giữ mapping khi lưu và khi dùng lại sơ đồ.
- Mock: sự kiện thứ 6 "Chung kết Cúp Bóng đá Sao Đêm 2027", 10.752 ghế, 72 khu.
- `server.mjs`: kiểu MIME cho `.glb`.

## 3. Kiểm chứng (đã chạy thật)

| Lệnh                                        | Kết quả                                                                                              |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| event: `test` / `lint` / `typecheck`        | 129/129 / 0 lỗi / đạt                                                                                |
| web: `test`                                 | 496/496                                                                                              |
| web: `lint`, `typecheck`, `gen:api:check`   | 0 lỗi (4 cảnh báo có sẵn), đạt, đạt                                                                  |
| web: `build`                                | Đạt; gói 3D 170 KB gzip nạp riêng, GLB 115 KB                                                        |
| `pnpm build` toàn repo, `format:check`      | Build đạt 18/18 gói; format chỉ báo 8 file ngoài task (`roadmap.sh-projects/`, `.github/modernize/`) |
| Chrome headless, 1366×900 và 390×844 (chạm) | Bấm khán đài → đúng khu 2D → xem từ chỗ ngồi → quay lại                                              |
| Chrome headless, giữ ghế                    | Giữ 2 ghế khu 203 → sang trang đặt vé                                                                |
| Chrome headless, tắt WebGL                  | Chỉ còn 2D, trang dùng bình thường                                                                   |

Test trong `seed.spec`, `explore.spec`, `event-mocks.spec` đổi kỳ vọng vì danh sách mẫu thêm một sự kiện; không bỏ assertion nào.

**Chưa kiểm chứng:**

- Điện thoại thật: Chrome thử dùng WebGL giả lập bằng phần mềm nên chưa đo được FPS; chụm hai ngón chưa thử tay.
- Backend thật: chưa chạy stack, `test:int` của event cần Docker. Seed của event-service chưa có sự kiện bóng đá.
- Trình chỉnh sơ đồ của Organizer với sơ đồ có 3D: mới có unit test, chưa bấm thử.

## 4. Thay đổi hợp đồng / thư viện mới

- **CONTRACT CHANGE:** thêm trường tùy chọn `model_3d` vào layout sơ đồ ghế (ADR-0039). Tương thích ngược.
- Thư viện chạy: `three` 0.187.0. Thư viện lúc dev: `@types/three`, `@gltf-transform/{core,extensions,functions}`, `meshoptimizer` (chỉ để dựng GLB). Tất cả MIT, phát hành gần nhất tháng 9–10/2026.

## 5. Lần chạy 2 (2026-12-15): ghế 3D rời

Vũ góp ý ghế dính vào nhau, chỉ là mặt phẳng. Đã thay hoa văn phẳng bằng bậc khán đài và 33.117 ghế rời (mặt ngồi, lưng tựa; ghế gần mắt có bo cạnh và chân), thêm bóng đổ và bầu trời khi ngồi trong sân.

- Web: `test` 499/499 (thêm 3 test xếp ghế), `lint` 0 lỗi, `typecheck` và `build` đạt; gói 3D 173 KB gzip, GLB không đổi.
- Đo trên cả 72 khu: khu nào cũng có ghế, hai ghế gần nhất cách 0,74 m (ghế rộng 0,54 m); tính vị trí ghế mất 29 ms trên máy dev.
- Cảnh nặng hơn trước (khoảng 900.000 tam giác so với 2.800). **Chưa đo trên điện thoại thật.**

## 6. Lần chạy 3 (2026-12-15): góc nhìn từng ghế, vật liệu, lan can, đèn sân

- "Xem từ ghế …" lấy đúng hàng và số ghế đang chọn. Đổi hàng/ghế ở bộ chọn, hoặc bấm ghế khác ngay trong sân (kể cả khu khác) thì camera chuyển tới đó. Mở khu mới thì mặc định là ghế giữa khu (trước là A1).
- Thêm vân cỏ, vân bê tông, lan can mép khán đài, bốn cột đèn (chỉ hiện khi ngồi thử), trời tối.
- Đo đường nhìn từ từng ghế tới giữa sân phát hiện mô hình gốc để tầng trên đè lên các hàng sau của tầng dưới, và vách kính cùng trần mái che tầng 3. Đã sửa: còn 21.859 ghế trong cảnh (số 33.117 ở mục 5 tính cả hàng bị đè), 7 ghế ở góc mái (khu 303, 304, 321, 322) vẫn bị che.
- Kiểm chứng: xem bảng dưới.

| Lệnh                               | Kết quả |
| ---------------------------------- | ------- |
| web `test`                         | 503/503 |
| web `lint` / `typecheck` / `build` | Đạt     |

## 7. Lần chạy 4 (2026-12-15): chọn ghế ngay trong 3D, bỏ sơ đồ 2D

Vũ yêu cầu chọn từng ghế trong 3D và bỏ hẳn phần 2D. Các mục trên mô tả bản cũ (chọn khu ở 3D, chọn ghế ở 2D).

- Mỗi ghế trong cảnh là đúng một ghế bán. Layout mẫu đổi cho vừa khán đài: 18.676 ghế, 72 khu (trước 10.752).
- Bấm khán đài → camera bay tới khu, nhìn vuông góc với hàng ghế, hiện tên hàng → bấm ghế là giữ. Ghế tô theo hạng vé, đã bán, người khác đang giữ (cam) và ghế của bạn (trắng, có thẻ tên).
- Bỏ nút chuyển 3D/2D. 2D chỉ còn cho sự kiện không có mô hình và máy không có WebGL.
- Sửa lỗi bậc gãy ở khe giữa hai khu tầng trên, và tọa độ âm trong layout mẫu làm sơ đồ 2D dự phòng sai hình.
- Đo trên mô hình thật: ghế gần nhau nhất cách 0,83 m; 6/18.676 ghế ở góc mái (khu 303, 304, 321, 322) bị mái che tầm nhìn tới giữa sân.

| Lệnh                                        | Kết quả                                                    |
| ------------------------------------------- | ---------------------------------------------------------- |
| web `test`                                  | 507/507                                                    |
| web `lint` / `typecheck` / `build`          | Đạt                                                        |
| Chrome headless 1366×1000 và 390×844 (chạm) | Chọn khu, giữ 5 ghế, ngồi thử, quay lại, trượt ngang: đúng |
| Chrome headless tắt WebGL                   | Về sơ đồ 2D                                                |
| Điện thoại thật, backend thật               | Chưa chạy                                                  |

## 8. Việc cần làm tiếp

- Sơn và Tuấn duyệt hợp đồng `model_3d`.
- Mô hình gốc đã đưa vào `apps/web/src/assets/models/camp-nou-stadium/` theo yêu cầu của Vũ. Ảnh phủ có nhãn hiệu thật và repo công khai: cân nhắc gỡ trước khi dùng thương mại.
- Lỗi nhỏ có sẵn, chưa sửa: trên màn hình 390 px, nút "Xác thực số điện thoại để chọn ghế" làm cột phải tràn vài px.
