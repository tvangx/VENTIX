# ADR-0039: Sơ đồ chỗ ngồi 3D gắn với layout

- **Trạng thái:** Đề xuất (Vũ yêu cầu làm; Sơn và Tuấn xem lại vì có đổi hợp đồng layout).
- **Ngày:** 2026-12-14
- **Liên quan:** layout sơ đồ ghế của event-service. Không đổi API booking, `event-contracts` hay schema DB (layout là `jsonb`). Số 0038 đã dùng trên nhánh `feat/merch-pickup-qr`.

## Bối cảnh

Trang chọn ghế chỉ có sơ đồ 2D (Konva). Vũ muốn xem sân vận động 3D, bấm khán đài để chọn ghế và xem trước tầm nhìn. Mô hình được giao là một khối, mảnh lưới chia theo ảnh phủ chứ **không tách khán đài**, và ảnh phủ có logo, nhãn hiệu thật.

## Quyết định

1. **CONTRACT CHANGE (thêm, tương thích ngược):** layout có trường tùy chọn `model_3d = { key, stands: [{ mesh, zone, block }] }`.
   - `key` chọn mô hình có sẵn trên web (`apps/web/src/lib/seatmap/stadium-models.ts`), không phải URL: layout do Organizer gửi lên nên không được quyết định web tải file từ đâu.
   - event-service kiểm tra: Khu phải có trong layout, mỗi mesh và mỗi Khu gắn tối đa một lần, nếu sai trả `400 INVALID_MODEL_3D`. Được phép chỉ gắn một phần số Khu.
   - Web cũ bỏ qua trường lạ; web mới gặp `key` lạ thì dùng 2D.
2. **Cắt khán đài bằng script** (`apps/web/scripts/build-stadium.mjs`): chia theo tầng (độ cao) và cung (mặt phẳng đứng qua tâm sân) thành 72 mesh `stand_<số khu>`. Bỏ toàn bộ ảnh phủ, dựng lại sân cỏ, nén meshopt.
3. **Dùng thẳng three.js**, không dùng `@react-three/fiber`: cả cảnh chỉ có một thành phần, giống cách sơ đồ 2D dùng thẳng Konva. Gói 3D được nạp lười, chỉ khi layout có `model_3d`.
4. **Chọn khu và chọn ghế ngay trong 3D** (Vũ chốt 2026-12-15, thay cho quyết định ban đầu là chọn ghế ở 2D). Bấm khán đài thì camera bay tới khu, bấm ghế là giữ ghế qua API hiện có. Sự kiện có mô hình 3D không còn nút chuyển sang 2D; sơ đồ 2D chỉ còn dùng cho sự kiện không có mô hình, và khi không có WebGL 2, tải lỗi hoặc mất ngữ cảnh WebGL.
5. **Ghế và bậc dựng lúc chạy** (`apps/web/src/lib/seatmap/stadium-seats.ts`, sửa 2026-12-15): mặt dốc phẳng của mô hình được chia thành đúng số hàng của Khu và xếp đúng số ghế mỗi hàng trong layout, vẽ bằng `InstancedMesh` nên file tải về không tăng. Không xếp ghế ở phần nằm dưới tầng trên vì không nhìn thấy sân. **Mỗi ghế trong cảnh là một ghế bán** (`standRows` quy đổi thứ tự), nên màu, tình trạng và góc nhìn đều theo từng ghế. Khu đông hơn sức chứa của khán đài thì ghế tự nhỏ lại.

## Phương án đã cân nhắc

- **Mapping theo quy ước tên mesh = tên Khu:** bỏ, Organizer đổi tên Khu là mất liên kết.
- **Draco:** bỏ, bộ giải mã là file WASM phải phục vụ riêng; meshopt nhúng sẵn trong JS và file đã đủ nhỏ.
- **Chọn khu ở 3D, chọn ghế ở 2D:** đã làm lúc đầu rồi bỏ, người dùng phải nhảy qua lại giữa hai sơ đồ. Ghế nhỏ trên điện thoại được xử lý bằng cách mở khu đủ gần (mỗi ghế rộng khoảng 22 px) và trượt ngang.
- **Giữ ảnh phủ gốc:** bỏ, giấy phép CC BY của mô hình không bao gồm quyền dùng nhãn hiệu.

## Hệ quả

- Organizer chưa có giao diện để gắn mô hình: hiện phải gửi `model_3d` qua API. Trình chỉnh sơ đồ giữ nguyên mapping khi lưu lại hoặc dùng lại sơ đồ, tự bỏ khán đài của Khu đã xóa hay đổi tên.
- Thêm sân khác: thêm file GLB, một mục trong `stadium-models.ts` kèm ghi nguồn, rồi khai báo mapping trong layout.
