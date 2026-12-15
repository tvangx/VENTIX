# Mô hình 3D

## `football-stadium.glb`

- **Nguồn:** ["Camp Nou Stadium"](https://sketchfab.com/3d-models/camp-nou-stadium-37c9bfbd9ee64b90bd67ab7f500317e1) của [farhad.Guli](https://sketchfab.com/farhad.Guli) trên Sketchfab.
- **Giấy phép:** [Creative Commons Attribution 4.0](https://creativecommons.org/licenses/by/4.0/). Được dùng, sửa, kể cả thương mại, với điều kiện **ghi nguồn và nêu đã chỉnh sửa**. Trang chọn ghế hiện dòng này dưới sơ đồ; không được bỏ. Nội dung nằm ở `src/lib/seatmap/stadium-models.ts`.
- **Đã sửa:** tách khán đài thành 72 khu (`stand_101`…`stand_416`), bỏ toàn bộ ảnh phủ, dựng lại sân cỏ và khung thành, bỏ vách kính và trần mái che tầm nhìn tầng 3, lùi hai bảng điện tử ra sau 7 m, nén meshopt. Từ 3,1 MB còn khoảng 112 KB.

Ảnh phủ gốc có logo và nhãn hiệu thật (câu lạc bộ, nhà tài trợ). Giấy phép CC BY chỉ cho quyền với mô hình, không cho quyền với nhãn hiệu, nên **không hiển thị ảnh phủ gốc trên web**.

Mô hình gốc chưa sửa nằm ở `camp-nou-stadium/` (cùng tác giả và giấy phép trên), chỉ để tham khảo và tạo lại file GLB. Web không import thư mục này nên nó không vào bản build.

Tạo lại file:

```bash
pnpm --filter @ticketing/web model:stadium src/assets/models/camp-nou-stadium/source/Desktop/Camp_Nou.dae
```

Số khu: chữ số đầu là tầng, hai chữ số sau đếm theo chiều kim đồng hồ nhìn từ trên xuống, bắt đầu từ giữa khán đài có mái. Tầng 1 có 16 khu, tầng 2 và 3 có 24 khu, tầng 4 chỉ có ở khán đài đối diện mái che (`409`–`416`).
