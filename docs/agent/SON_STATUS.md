# Trạng thái task — Sơn

## Issue #116 — bản nháp sơ đồ từ ảnh (chỉ khung API) — 2026-12-02

- In review (chưa mở PR): API tạo/xem bản nháp với bộ nhận dạng giả, mặc định tắt. CONTRACT CHANGE theo [ADR-0024](../adr/0024-seat-map-draft-skeleton.md), xem [run report](runs/ISSUE-116.md). Nhận dạng ảnh thật chờ Tuấn chọn nhà cung cấp.

## Issue #118 — mẫu sơ đồ theo địa điểm — 2026-12-02

- In review (chưa mở PR): CRUD mẫu theo địa điểm và `seat-maps/from-template`. CONTRACT CHANGE theo [ADR-0023](../adr/0023-venue-seat-map-templates.md), xem [run report](runs/ISSUE-118.md). Giao diện chờ Vũ.

## Issue #115 — sửa từng ghế — 2026-12-02

- In review (chưa mở PR): ngoại lệ theo ghế, ghế khóa, publish so số ghế với số vé. CONTRACT CHANGE theo [ADR-0022](../adr/0022-per-seat-overrides.md), xem [run report](runs/ISSUE-115.md). Wizard sửa ghế còn chờ Vũ.

## Issue #117 — OpenAPI placement của seat map — 2026-12-02

- In review (chưa mở PR): tách schema khung và đa giác, `rotation` không còn bắt buộc. Chỉ đổi mô tả OpenAPI event. Xem [run report](runs/ISSUE-117.md).

## Task mới S-605 — 2026-11-24

- S-605 Upload ảnh banner (presign/confirm, WebP/thumbnail, URL công khai, module storage dùng chung): **Todo**, chỉ có tài liệu. Xem [spec](../specs/s-605-image-upload.md) và [run report](runs/S-605.md).
- Đã chốt 2026-11-24 (A + A): (1) CONTRACT CHANGE additive cho OpenAPI `event`; (2) banner public-read trực tiếp từ MinIO qua `PUBLIC_ASSET_BASE_URL`. Còn việc `infra/`: policy anonymous read prefix `public/`. Phụ thuộc S-105, S-201, S-204 đã xong; V-201 đang chờ URL ảnh công khai.

## Cập nhật S-204/V-201 — 2026-11-18

- Phần bổ sung catalog cho màn Khám phá của V-201 đang In review tại [#94](https://github.com/tvangx/VENTIX/pull/94), đồng bộ main sau khi #91/#92/#93 được tích hợp và xử lý xung đột tài liệu. Xem [run report S-204](runs/S-204.md).

## Cập nhật S-503 — 2026-11-18

- S-503 In review tại [#92](https://github.com/tvangx/VENTIX/pull/92), đã đồng bộ với main sau khi #91/#93 được tích hợp. Giữ cả cập nhật S-503 và S-504 khi xử lý xung đột tài liệu. Xem [run report](runs/S-503.md).

## Cập nhật S-504 — 2026-11-17

- S-504 In review cho dữ liệu đã có trong Identity và Ticket. Địa chỉ giao hàng chờ phần lưu trữ Merch. Xem [run report](runs/S-504.md).

## Cập nhật S-602 — 2026-11-17

- S-602 In review. Sửa lỗi ghép S-401/S-502 làm hỏng test cấu hình và Prisma schema của Ticket trên main. Xem [run report](runs/S-602.md).

## Đối chiếu S-603 — 2026-11-13

- Tuần 1–2 và S-301 đã merge main qua #36/#65/#69/#70. Bảng snapshot cũ bên dưới giữ lịch sử.
- S-302–S-305 và S-401–S-404 đã triển khai trong #85. #85/#86 S-502/#87 S-503/#88 S-505 đều CI build/security xanh tại lần đối chiếu, chưa có review. #87 base #86. Giữ trạng thái In review.
- S-603 In review [#89](https://github.com/tvangx/VENTIX/pull/89), gồm [SRS/UC](../specs/son-domain-srs-uc.md), [ERD](../erd/son-domain-s603.md), [sequence](../sequence/son-domain-s603.md) và ADR-0007. [Run report](runs/S-603.md).
- S-405/S-501 chờ hợp đồng #82 đang mở, S-504 chờ S-305/#85, S-601 chờ G3. STATUS ghi T-501–T-505 Todo, cần team xác nhận gate thực tế trước S-601.
- S-602 chưa có bug Sơn hiện hành đủ đầu vào sau đối chiếu open issues. Các issue tuần 1 còn mở cần chủ dự án đối chiếu đóng theo merge, không coi là bug đang tái hiện. S-604 cần lịch, môi trường và người tham gia tập dượt, chưa có biên bản.

## Đối chiếu GitHub ngày 2026-11-11

- S-101 đã merge main qua #36; S-102–S-107 đã vào main qua #65 (`66c63b7`). Bảng tuần 1 bên dưới là snapshot lịch sử, không phải trạng thái hiện tại.
- S-201–S-206 đã merge nhánh tích hợp qua #60/#62/#64/#66/#67/#68. PR [#69](https://github.com/tvangx/VENTIX/pull/69) đưa tuần 2 lên main: build/security xanh, chưa có review, GitHub báo blocked tại thời điểm đối chiếu. Chưa merge main.
- S-301 chỉ phụ thuộc T-103/T-301a đã Done trên main, được phép bắt đầu độc lập theo bàn giao.
- Phạm vi lô còn lại theo plan: S-301–305, S-401–405, S-501–505, S-601–604. Mỗi task một nhánh/PR; kiểm tra phụ thuộc và approval trước task kế tiếp. Không làm lại tuần 1–2.

| ID    | Tuần | Tên                            | Trạng thái | Nhánh                          | Ghi chú                                                                                |
| ----- | ---- | ------------------------------ | ---------- | ------------------------------ | -------------------------------------------------------------------------------------- |
| S-301 | 3    | Phát hành vé từ OrderConfirmed | In review  | feat/ticket-s301-issue-tickets | [Run report](runs/S-301.md); 8 unit, 15 integration, 2 concurrency pass; chờ CI/review |

PR S-301 [#70](https://github.com/tvangx/VENTIX/pull/70) đã mở ngày 2026-11-12. Người dùng cho phép tiếp tục S-302 từ nhánh S-301 trong lúc chờ reviewer, mỗi task giữ nhánh và PR riêng. Các PR sẽ merge theo phụ thuộc sau khi đủ CI và review.

S-302 In review trên `feat/ticket-s302-totp-wallet`, base nhánh S-301, PR [#71](https://github.com/tvangx/VENTIX/pull/71). Unit 16/16, wallet HTTP 3/3, concurrency 2/2, lint/typecheck/build pass. Xem [run report](runs/S-302.md).

S-303 In review ở PR [#73](https://github.com/tvangx/VENTIX/pull/73) trên `feat/ticket-s303-revoke-refunded`. Theo yêu cầu tiếp tục của người dùng, hợp đồng [#72](https://github.com/tvangx/VENTIX/issues/72) được triển khai ở PR [#74](https://github.com/tvangx/VENTIX/pull/74), base #71. PR #73 đổi base sang nhánh hợp đồng. Unit 16/16, integration 27/27, concurrency 3/3 pass, contract 29/29 pass. Xem [run report](runs/S-303.md). Tuấn review version/rollout sau khi code hoàn tất.

Đối chiếu ngày 2026-11-12 cho thấy PR #70 và #71 có build/security xanh. PR #70 rerun thành công sau timeout test auth-guard ở lượt CI đầu. Các PR vẫn chờ review trước merge main.

S-304 In review ở PR [#75](https://github.com/tvangx/VENTIX/pull/75), nhánh `feat/resale-s304-schema-price-cap`, base S-303. Unit 8/8, integration 11/11 và concurrency 1/1 pass. Quote dùng giá API Ticket, luồng tạo/freeze listing thuộc S-404. Xem [run report](runs/S-304.md).

S-305 In review trên PR [#76](https://github.com/tvangx/VENTIX/pull/76), nhánh `feat/identity-s305-kyc`. Người dùng chọn email tài khoản + Mailpit local. Identity 23 unit, 49 integration và 3 concurrency pass trên source cuối, bao gồm fingerprint idempotency độc lập JWT. SMTP Mailpit và audit Kafka đã kiểm tra thật, KYC vẫn là email + thông tin tự khai. Xem [run report](runs/S-305.md).

S-401 In review trên PR [#77](https://github.com/tvangx/VENTIX/pull/77), nhánh `feat/ticket-s401-staff-packages`, base S-305 #76. Gate/Staff/package, tenant binding lifecycle, AES-GCM/RSA-OAEP tương thích WebCrypto. Ticket 19 unit, 35 integration, 5 concurrency pass, build 16/16. Xem [run report](runs/S-401.md).

## Snapshot bàn giao tuần 1 — 2026-10-25

Sơn giao làm theo lô S-101–S-107 ngày 2026-10-25. Mỗi task có nhánh riêng;
nhánh sau có thể dựa trên nhánh trước để kiểm thử tích hợp trước khi review.
In review chỉ có nghĩa cài đặt và kiểm thử local; Done chờ người review và merge.

| ID    | Tuần | Tên                            | Trạng thái | Nhánh                               | Ghi chú                                                                  |
| ----- | ---- | ------------------------------ | ---------- | ----------------------------------- | ------------------------------------------------------------------------ |
| S-101 | 1    | Schema Identity                | Done       | feat/identity-s101-schema           | Unit 4, integration 13 pass; native PostgreSQL 17                        |
| S-102 | 1    | Email auth, JWT/JWKS, rotation | Done       | feat/identity-s102-auth             | Unit 5, integration 21, concurrency 1 pass                               |
| S-103 | 1    | Google OAuth PKCE              | Done       | feat/identity-s103-google-oauth     | Unit 12, integration 25 pass; chưa Google thật                           |
| S-104 | 1    | RBAC, tenant, Admin seed       | Done       | feat/identity-s104-rbac-tenant      | Integration 30 pass; role/tenant/revocation/Admin seed                   |
| S-105 | 1    | Organizer, duyệt, MinIO        | Done       | feat/identity-s105-organizer        | Kiểm thử MinIO thật 1/1 qua trên PR #65.                                 |
| S-106 | 1    | OpenAPI + request mẫu          | Done       | docs/identity-s106-openapi-requests | Export, contract test, TypeScript generation; Postman 18 request         |
| S-107 | 1    | Schema Event                   | Done       | feat/event-s107-schema              | Unit 4, integration 14 pass; FK/immutability/rollback                    |
| S-201 | 2    | CRUD Event và tenant           | Done       | feat/event-s201-implementation      | PR #60 đã merge vào nhánh tích hợp.                                      |
| S-202 | 2    | Seat map và sinh ghế           | Done       | feat/event-s202-seat-map            | PR #62 đã merge. Tạo 10.000 ghế dưới 5 giây.                             |
| S-203 | 2    | Duyệt và publish sự kiện       | Done       | feat/event-s203-lifecycle           | PR #64 đã merge. Kafka lifecycle v2, 41 test pass.                       |
| S-204 | 2    | Catalog sự kiện công khai      | Done       | feat/event-s204-public-catalog      | PR #66 đã merge. Redis, ETag và tải đọc đã kiểm chứng.                   |
| S-205 | 2    | Seed dữ liệu Event             | Done       | feat/event-s205-seed                | PR #67 đã merge. 3 sự kiện, 10.000 ghế, chạy lặp được.                   |
| S-206 | 2    | API hạng vé theo ghế           | Done       | feat/event-s206-seat-classes        | PR #68 đã merge. 10.000 ánh xạ, khóa nội bộ và Kong T-206 đã kiểm chứng. |

S-101 vào main qua PR #36, S-102–S-107 qua PR #65. S-201–S-206 được
tích hợp theo các PR trong bảng và đưa vào main theo lô tuần 2.

## Kiểm chứng cuối lô — 2026-10-25

- Checkout tích hợp: feat/event-s107-schema; các nhánh trước vẫn giữ riêng từng task.
- Format toàn repo pass, build 16/16 package pass; lint/typecheck/unit qua Turbo: 51/51 task pass (có cache cho phần không đổi), tổng 129 unit test.
- Identity integration 40/40; refresh concurrency 1/1 với 50 request; Event integration 14/14. Tổng 55 integration/concurrency test đã chạy lại thật trên bản tích hợp.
- DB kiểm thử: PostgreSQL 17 native, role identity_user/event_user riêng; không phải bằng chứng Testcontainers/PostgreSQL 16 hay make up/verify.
- OpenAPI export tái lập và sinh TypeScript declarations qua tsc; Postman 18 request, chưa chạy GUI Postman.
- Google thật chưa chạy vì chưa có credentials. MinIO thật chưa kiểm chứng vì test container không khởi động được (Could not find a working container runtime strategy).
- Audit prod còn đúng 29 advisory như origin/main (14 high, 13 moderate, 2 low), chênh lệch ID advisory 0. Security/CI chưa được xác nhận xanh.
- Main vẫn cf90586; các kết quả kiểm chứng trên được ghi nhận trước khi push/tạo PR. Done chờ quy trình review của nhóm.

## Pull request — đã push ngày 2026-10-25

Sơn đã yêu cầu commit, push và tạo MR. Repo GitHub dùng pull request; đã push 7
nhánh và tạo từng PR riêng theo task. Các thay đổi code đã commit từ lượt triển
khai; không tạo commit rỗng. Chưa merge hoặc bật auto-merge.

| Task  | PR                                       | Base để review                      |
| ----- | ---------------------------------------- | ----------------------------------- |
| S-101 | https://github.com/tvangx/VENTIX/pull/36 | main                                |
| S-102 | https://github.com/tvangx/VENTIX/pull/37 | feat/identity-s101-schema           |
| S-103 | https://github.com/tvangx/VENTIX/pull/38 | feat/identity-s102-auth             |
| S-104 | https://github.com/tvangx/VENTIX/pull/39 | feat/identity-s103-google-oauth     |
| S-105 | https://github.com/tvangx/VENTIX/pull/40 | feat/identity-s104-rbac-tenant      |
| S-106 | https://github.com/tvangx/VENTIX/pull/41 | feat/identity-s105-organizer        |
| S-107 | https://github.com/tvangx/VENTIX/pull/42 | docs/identity-s106-openapi-requests |

Review/merge theo thứ tự và cập nhật base/đồng bộ nhánh phụ thuộc sau mỗi lần
merge. CI là kết quả riêng trên GitHub, không suy từ các test local đã pass.
