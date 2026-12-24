# seed-demo: bộ dữ liệu demo đầy đủ

`make seed-demo` (hoặc `node scripts/seed-demo/index.mjs --yes`) **xóa toàn bộ dữ liệu nghiệp vụ** trên môi trường dev local rồi nạp một bộ dữ liệu lớn, nhất quán, để mọi màn hình của web, staff-pwa và các trang quản trị đều có dữ liệu giống thật.

> Chỉ dùng cho dev hoặc demo local. Script từ chối chạy khi `NODE_ENV=production`, khi URL dịch vụ không phải localhost, hoặc khi thiếu cờ `--yes`.

## Dùng cho máy deploy

Script không chạy thẳng trên EC2 (`NODE_ENV=production`, cổng DB không mở). Seed trên máy local rồi chuyển dữ liệu lên, theo [infra/deploy/README.md](../../infra/deploy/README.md):

1. `make seed-demo` trên máy local, trong ngày demo hoặc tối hôm trước.
2. `infra/deploy/export-local-data.ps1`, chép gói lên EC2 rồi chạy `infra/deploy/restore-local-data.sh`.

Trên EC2 phải có đúng khóa `TICKET_ENCRYPTION_KEYS` và `FINANCE_BANK_ENCRYPTION_KEYS` của máy local, nếu không vé đã seed không hiện được mã QR. Tài khoản và mật khẩu cũng là của máy local.

## Điều kiện

- `make up` đã chạy, đủ các service ứng dụng (dev-apps) và hạ tầng (Postgres, postgres-ai, Redis, Kafka, MinIO).
- Máy có mạng ra `images.unsplash.com`. Ảnh tải về được cache trong `.seed-tmp/images/` (đã có trong `.gitignore`), nên lần chạy sau không cần tải lại.
- Biến trong `.env`:
  - `ADMIN_EMAIL`, `ADMIN_PASSWORD` cho tài khoản quản trị.
  - `SEED_DEMO_PASSWORD` (≥ 12 ký tự), mật khẩu chung của mọi tài khoản demo. Nếu không đặt, script dùng `SEED_ROLES_PASSWORD`.
  - Tùy chọn `SEED_DEMO_EMAIL_DOMAIN` (mặc định `ventix.local`).
  - Tùy chọn `SEED_COMPOSE_ARGS` nếu chạy compose khác cấu hình mặc định của Makefile.

## Những gì bị xóa và những gì được giữ

| Bị xóa (TRUNCATE)                                                                                          | Được giữ                                                                                               |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Toàn bộ bảng nghiệp vụ của identity, event, booking, payment, ticket, resale, merch, notification, finance | Bảng `_prisma_migrations`, `identity.roles`, `notification.templates`, `payment.mock_gateway_settings` |
| `ai.items` (kéo theo interactions, item_neighbors) và `ai.outbox_events`                                   | Kho tri thức AI (`faq_documents`, `faq_chunks`), lịch sử chat, `eval_cases`, `llm_usage`, `categories` |
| Redis (FLUSHALL)                                                                                           |                                                                                                        |
| Object MinIO dưới `public/`, `staging/` của banner và merch, `organizers/` của hồ sơ                       | Bucket và các prefix khác                                                                              |

Kho tri thức AI đang trống (máy mới, chưa chạy `make seed`) thì script tự nạp tài liệu cho trợ lý chat.

## Dữ liệu được tạo

Số liệu cố định theo seed ngẫu nhiên `20261215`. Mốc thời gian tính tương đối từ thời điểm chạy, nên dữ liệu luôn có sự kiện đã qua, đang diễn ra và sắp tới.

- **Tài khoản:** 930, gồm admin, 11 chủ ban tổ chức, 2 nhân viên soát vé cho mỗi ban tổ chức đã duyệt và 900 người mua có họ tên, số điện thoại Việt Nam. 3 người mua bị khóa (LOCKED).
- **Ban tổ chức:** 11 công ty hư cấu. 8 đã duyệt, 2 chờ duyệt, 1 bị từ chối. Ban tổ chức nào có mã số thuế thì có giấy phép kinh doanh PDF trong MinIO.
- **Sự kiện:** 39 sự kiện tại 24 địa điểm (tên và địa chỉ thật).
  - Theo thời gian: 13 đã kết thúc, 1 bị hủy (đã hoàn tiền), 2 đang diễn ra, 18 sắp diễn ra (3 trong số này chưa mở bán).
  - Chưa công bố: 2 bản nháp, 2 chờ duyệt, 1 bị từ chối có lý do. Bản nháp «Sóng Âm Unplugged Tour 2027» và sự kiện chờ duyệt «Đêm Cải lương: Tiếng Trống Mê Linh» có đợt bán đã mở, nên duyệt và công bố xong là mua được ngay.
  - Sự kiện theo dịp cố định (đón năm mới 31/12, Tết, Valentine) dùng ngày thật (`date`); «Acoustic Night» luôn vào tối nay hoặc tối mai (`nextEvening`).
  - Có cả sơ đồ ghế ngồi lẫn khu đứng (GA), sân vận động 3D, phiên mở bán, hàng chờ, giới hạn vé mỗi người, banner, mô tả chi tiết kèm "Thể loại" cho AI.
- **Merch:** 80 sản phẩm, 154 SKU, tồn kho và mức cảnh báo, combo, ảnh sản phẩm.
  - **Đơn hàng:** khoảng 9.500 đơn. Khoảng 8.300 đơn thành công qua VNPay (bản ghi giao dịch theo định dạng sandbox), khoảng 20.400 vé (12.400 vé là của trận bóng ở sân 3D), doanh số khoảng 14 tỷ đồng, khoảng 15% đơn kèm merch. Số còn lại là đơn hết hạn, đơn bị hủy và đơn thanh toán thất bại.
- **Vận hành:** cổng soát vé cho mọi sự kiện đã công bố (có cổng VIP), phân công nhân viên (`staff@` trực mọi cổng của Sóng Âm), check-in 90–97% cho sự kiện đã qua. Có cả lượt quét trùng, sai cổng và mã không hợp lệ. Merch đã nhận tại quầy.
- **Tài chính:** tài khoản nhận tiền nền tảng và ban tổ chức, đối soát VNPay hằng tháng, quyết toán ở đủ trạng thái (đã trả, chờ duyệt, đã duyệt, tạm giữ, bị từ chối rồi yêu cầu lại), hóa đơn, sổ cái.
- **Resale:** 45 tin niêm yết, rải trong khoảng 3 tuần gần nhất. Có tin bị hủy, tin đã bán (kèm chuyển quyền vé), vé mua lại đã check-in ở sự kiện đang diễn ra, payout cho người bán ở nhiều trạng thái và 1 tranh chấp.
- **Thông báo:** thông báo in-app và email theo từng sự kiện nghiệp vụ. Email lịch sử được đánh dấu đã gửi; thông báo cũ phần lớn đã đọc.
- **AI gợi ý:** lượt xem và click (có cả người dùng ẩn danh), lượt mua lấy từ đơn thật. Script gọi `rebuild-reco` để tính lại bảng hàng xóm.

## Soát vé cho vé mua sau khi seed

Vé mới phát chưa thuộc cổng nào nên quét sẽ báo sai cổng cho tới khi ban tổ chức gán ở trang "Cổng soát vé". Để demo quét được ngay, script cài trong `ticket_db` trigger `seed_demo_assign_gate` (`BEFORE INSERT ON tickets`, **chỉ dev/demo**, không nằm trong migration): vé chưa có cổng được gán vào **cổng chính** của sự kiện (`Cổng A` hoặc `Cổng chính`), kể cả vé VIP, để lúc demo chỉ phải nhớ một cổng. Vé đã phát từ trước của các sự kiện còn xa cũng vào cổng chính; riêng sự kiện trên 8.000 vé được chia đều các cổng thường để gói vé offline không vượt giới hạn 10.000 vé.

Giới hạn:

- Sự kiện **tạo mới trong lúc demo** chưa có cổng, vé của nó vẫn không quét được.
- Vé đã được gán cổng thì API không chuyển sang cổng khác (`TICKET_GATE_ALREADY_ASSIGNED`); `assign-gate` của staff-pwa có thể báo "vé thuộc cổng khác".
- Phân công đã bị thu hồi bằng tay không được bật lại.
- Trigger đi theo bản dump của `infra/deploy/export-local-data.ps1`, nên máy deploy nạp snapshot cũng tự gán cổng. Muốn gỡ: `DROP TRIGGER seed_demo_assign_gate ON tickets;`.

## Tài khoản demo

Mật khẩu là `SEED_DEMO_PASSWORD`; tài khoản admin dùng `ADMIN_PASSWORD`.

| Vai trò               | Email                        | Ghi chú                                                                                                                                                                                                                    |
| --------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ADMIN                 | `ADMIN_EMAIL`                | duyệt sự kiện, tài chính, resale                                                                                                                                                                                           |
| ORGANIZER             | `organizer@<domain>`         | Công ty TNHH Giải trí Sóng Âm: 3 sự kiện đã kết thúc (quyết toán đã chi, đã duyệt, bị từ chối rồi chi lại), 4 sắp diễn ra, 1 nháp, 1 bị từ chối                                                                            |
| ORGANIZER (chờ duyệt) | `organizer-pending@<domain>` | hồ sơ đang chờ admin duyệt                                                                                                                                                                                                 |
| STAFF                 | `staff@<domain>`             | soát vé cho Sóng Âm                                                                                                                                                                                                        |
| BUYER                 | `buyer@<domain>`             | 11 đơn, mỗi đơn 2 vé: vé đã dùng, vé sắp tới, vé được hoàn do sự kiện hủy; vé và merch chưa nhận của «Acoustic Night» (Sóng Âm) để `staff@` soát thử; 1 tin resale đang bán, 1 vé đã bán lại (payout đã chi), 1 vé mua lại |
| BUYER 2               | `buyer2@<domain>`            | chưa có đơn nào: tranh ghế, mua lại vé, thử khóa tài khoản                                                                                                                                                                 |

Email của các chủ ban tổ chức khác được in ở cuối lần chạy.

## Cách hoạt động

Script **không** ghi thẳng vào mọi bảng, mà đi theo luồng thật của hệ thống ở mức có thể:

1. Ghi dữ liệu nguồn (sự kiện, đơn, thanh toán) vào DB của service sở hữu, kèm bản ghi **outbox** với envelope từ `@ticketing/event-contracts`. Relay của từng service phát sự kiện lên Kafka. Consumer thật tạo dữ liệu phái sinh: vé (có secret mã hóa), doanh thu và sổ cái finance, phiếu nhận merch, thông báo, item AI.
2. Những luồng có mã hóa hoặc ràng buộc sổ cái chạy qua **API thật**: tài khoản ngân hàng, đối soát, quyết toán, niêm yết và mua resale, check-in vé bán lại.
3. Sau cùng, script lùi `created_at` của dữ liệu phái sinh về đúng mốc lịch sử, vì consumer ghi `now()`. Bảng append-only của finance được cập nhật với `session_replication_role = replica`. Cuối cùng script khởi động lại booking để nạp trạng thái ghế vào Redis.

Những chỗ đi tắt:

- Thanh toán VNPay lịch sử được ghi trực tiếp vào `payment_db`, không gọi sandbox.
- Hoàn tiền của sự kiện bị hủy được ghi sẵn ở trạng thái SUCCEEDED. Nhờ vậy `EventCancelled` không kích hoạt hoàn tiền thật qua VNPay.
- Check-in của vé thường được ghi thẳng vào `ticket_db`, tất cả là quét online. Chỉ vé mua lại mới check-in qua API.
- Email lịch sử được đánh dấu SENT kèm `delivery_logs`, không gửi qua SMTP.

## Ảnh

Ảnh lấy từ [Unsplash](https://unsplash.com) theo [Unsplash License](https://unsplash.com/license): dùng miễn phí, kể cả cho mục đích thương mại, không cần ghi nguồn. Script không dùng ảnh có logo hoặc thương hiệu. Ảnh được tải về một lần, chuyển sang WebP (1920px và thumbnail 480px) rồi lưu vào MinIO, không hotlink.

Danh sách ID ảnh: [data/images.mjs](data/images.mjs).

## Cấu trúc

```
index.mjs           điều phối, in tóm tắt
plan.mjs            dựng toàn bộ kế hoạch dữ liệu (tất định)
data/               ban tổ chức, địa điểm, sự kiện, merch, tên người, ảnh
lib/core.mjs        env, Postgres, outbox, HTTP, tiện ích thời gian
lib/storage.mjs     tải ảnh, xử lý bằng sharp, ghi MinIO
lib/safety.mjs      chốt chỉ chạy dev/local
lib/demo-gates.mjs  cổng, phân công, trigger gán cổng
phases/             wipe → identity → catalog → orders → operations → finance → resale → finalize
```
