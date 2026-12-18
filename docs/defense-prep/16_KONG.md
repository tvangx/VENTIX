# 16 — Kong API Gateway và xác thực (auth-guard)

## Cần biết trước

- [02 nhóm I](02_NEN_TANG_KIEN_THUC.md): API gateway, reverse proxy, rate limiting, CORS, correlation id.
- [02 nhóm E](02_NEN_TANG_KIEN_THUC.md): JWT, RS256 và HS256, JWKS, `kid`, issuer, audience.

**Ba câu tự kiểm:**

1. RS256 khác HS256 thế nào, và vì sao token đăng nhập phải dùng RS256 khi có 10 service cùng verify?
2. CORS bảo vệ ai: server hay trình duyệt của người dùng?
3. Rate limit theo IP gặp vấn đề gì khi đứng sau một reverse proxy hoặc tunnel?

## Tóm tắt 30 giây

Kong 3.8 chạy chế độ **DB-less**: cấu hình là một file YAML khai báo, không cần Postgres riêng. Kong là cửa vào duy nhất (cổng 8000). Nó định tuyến `/api/<svc>/*` tới đúng service và bỏ tiền tố (`strip_path`), gắn `X-Request-Id`, xử lý CORS, giới hạn kích thước body 2 MB, rate limit theo IP (chặt hơn ở các route nóng: holds 60/phút, checkout 20, queue/join 30, các route AI gọi LLM 20), và **chặn** `/metrics`, `/v1/internal`, docs của AI bằng cách trả 404. Kong **không** verify JWT: mỗi service tự verify bằng thư viện chung `@ticketing/auth-guard` (jose + JWKS của identity, chỉ RS256, có kiểm issuer và audience). Guard đăng ký toàn cục, mặc định từ chối; mở endpoint bằng `@Public()`, phân quyền bằng `@Roles()`, kiểm tenant bằng `assertSameOrganizer`.

## Bản chất

| Phương án                           | Ưu                                                                  | Nhược                                                     | Ventix              |
| ----------------------------------- | ------------------------------------------------------------------- | --------------------------------------------------------- | ------------------- |
| **Kong**                            | Plugin sẵn (rate limit, CORS, correlation-id, termination), DB-less | Bản OSS không tự lấy JWKS                                 | **Chọn** (ADR-0004) |
| Nginx thuần                         | Nhẹ, phổ biến                                                       | Rate limit, JWT phải tự cấu hình bằng Lua/module          | —                   |
| Traefik / Envoy                     | Hợp với k8s                                                         | Nhóm ít kinh nghiệm hơn                                   | —                   |
| Không gateway (gọi thẳng từng cổng) | Đơn giản                                                            | CORS, rate limit, chặn internal phải làm lặp ở 10 service | —                   |

| Verify JWT ở đâu                              | Ưu                                                                                  | Nhược                                                                                                         | Ventix   |
| --------------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | -------- |
| Chỉ ở gateway, service tin header `X-User-Id` | Service đơn giản                                                                    | Ai gọi thẳng được service (vào được mạng nội bộ) thì giả được người dùng; gateway thành điểm tin cậy duy nhất | Không    |
| **Ở từng service**                            | Phòng thủ nhiều lớp (zero trust); service an toàn kể cả khi bị gọi vòng qua gateway | Mỗi service tải JWKS và verify (tốn ít CPU)                                                                   | **Chọn** |
| Cả hai                                        | Chặn sớm token rác                                                                  | Kong OSS không có JWKS; cần plugin trả phí hoặc tự viết                                                       | Không    |

## Vận dụng trong Ventix

| Khái niệm                     | Vị trí                                                           | Vai trò                                                                                                                                                                     |
| ----------------------------- | ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DB-less, nạp lại cấu hình     | `infra/kong/kong.yml:1, 12`                                      | `make kong-reload`                                                                                                                                                          |
| Correlation id                | `kong.yml:15-19`                                                 | `X-Request-Id` (uuid), trả lại cho client; service ghi vào log                                                                                                              |
| CORS                          | `kong.yml:20-27`                                                 | Dev cho `localhost:5173/5174`; cho phép header `Idempotency-Key`, `X-Admission-Token`; demo chỉ cho domain demo (`infra/kong/kong.demo.yml:12`)                             |
| Chặn /metrics                 | `kong.yml:31-42`                                                 | regex ưu tiên 1000 → 404                                                                                                                                                    |
| Chặn docs AI                  | `kong.yml:45-56`                                                 |                                                                                                                                                                             |
| Chặn /internal                | `kong.yml:60-72`                                                 | Route **không gắn service** nên không thể chuyển tiếp nhầm; `preflight_continue` để OPTIONS cũng nhận 404                                                                   |
| Giới hạn body                 | `kong.yml:80-82`                                                 | 2 MB                                                                                                                                                                        |
| Rate limit chung              | `kong.yml:83-94`                                                 | identity 600/phút (dev; demo/prod 120), service khác 1200/phút/IP                                                                                                           |
| Rate limit route nóng         | `kong.yml:104-125` (booking), `:169-200` (ai)                    | Regex lookahead `~/api/booking(?=(?i:/v1/holds)(?:/                                                                                                                         | $))`: chỉ bỏ `/api/booking`, giữ `/v1/holds` cho upstream |
| IP thật sau Cloudflare Tunnel | `infra/compose/docker-compose.tunnel.yml:8-10`                   | `KONG_TRUSTED_IPS` = IP của container cloudflared, `KONG_REAL_IP_HEADER: CF-Connecting-IP`. Nhờ vậy rate limit tính đúng theo IP người dùng, không tính chung một IP tunnel |
| Verify JWT                    | `packages/auth-guard/src/jwt-verifier.ts:12-56`                  | `ALGORITHMS=["RS256"]`; JWKS remote cache 600 s, cooldown 30 s; kiểm issuer, audience, `exp`, `sub`; lệch đồng hồ cho phép 5 s                                              |
| Guard toàn cục                | `packages/auth-guard/src/auth.module.ts:16-17`; `guards.ts:8-30` | APP_GUARD JwtAuthGuard: không có `@Public` thì bắt buộc `Bearer`                                                                                                            |
| Phân quyền                    | `guards.ts:32-50`; `decorators.ts:13-14`                         | `@Roles("ADMIN")`: có ít nhất một role trong danh sách                                                                                                                      |
| Tenant                        | `decorators.ts:27-31`                                            | `assertSameOrganizer` → 403 TENANT_MISMATCH                                                                                                                                 |
| Lỗi chung                     | `jwt-verifier.ts:53-55`                                          | Mọi lỗi đều là 401 INVALID_TOKEN, không tiết lộ lý do                                                                                                                       |

```mermaid
sequenceDiagram
  participant B as Trình duyệt
  participant K as Kong :8000
  participant S as booking :3003
  participant I as identity (JWKS)
  B->>K: POST /api/booking/v1/holds<br/>Authorization: Bearer <RS256>, X-Admission-Token
  K->>K: block-* (regex 1000)? → không
  K->>K: route booking-holds (regex 100): rate limit 60/phút/IP, body ≤ 2 MB
  K->>K: correlation-id: X-Request-Id=uuid
  K->>S: POST /v1/holds (đã bỏ /api/booking)
  S->>S: JwtAuthGuard: thiếu @Public → verify
  S->>I: GET JWKS (chỉ khi gặp kid lạ, cache 600 s)
  S->>S: jwtVerify RS256, iss, aud, exp → req.user
  S->>S: RolesGuard (không có @Roles → qua)
  S->>S: AdmissionGuard (file 10)
  S-->>K: 201
  K-->>B: 201 + X-Request-Id
```

## Liên hệ báo cáo

| Báo cáo                                                                                     | Vị trí                        | Code                                                                  | Khớp? |
| ------------------------------------------------------------------------------------------- | ----------------------------- | --------------------------------------------------------------------- | ----- |
| Kong định tuyến, rate limit theo IP, mã yêu cầu, CORS, chặn đường nội bộ                    | 1.4.1, tr. 19–20 (PDF 37–38)  | Có đủ                                                                 | ✅    |
| Kong OSS không lấy JWKS; verify trong từng service bằng auth-guard; kiểm vai trò và tổ chức | 1.4.1; 2.6.1, tr. 50 (PDF 68) | Có                                                                    | ✅    |
| Kong chặn `/api/*/metrics` trả 404                                                          | 2.6.3                         | regex còn rộng hơn: mọi đường có `/metrics`                           | ✅    |
| H2.22: Kong (rate limit, định tuyến, CORS)                                                  | H2.22                         | ✅                                                                    | ✅    |
| Cổng 3001–3010                                                                              | 3.1                           | Khớp `kong.yml:7-8` (AGENTS.md ghi 3001–3009 vì viết trước khi có ai) | ✅    |

## Kịch bản lỗi

| #   | Tình huống                                        | Kết quả                                                                                                                                                                  |
| --- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Gọi `GET /api/payment/v1/internal/...` từ ngoài   | 404 (route block-internal)                                                                                                                                               |
| 2   | Gọi `GET /api/booking/metrics`                    | 404                                                                                                                                                                      |
| 3   | Token HS256 tự ký (alg confusion)                 | jose chỉ chấp nhận RS256 → 401                                                                                                                                           |
| 4   | Token của môi trường khác (sai iss hoặc aud)      | 401                                                                                                                                                                      |
| 5   | identity xoay khóa (kid mới)                      | jose gặp kid lạ thì tải lại JWKS (tối đa một lần mỗi 30 s)                                                                                                               |
| 6   | identity sập                                      | Token có kid đã cache vẫn verify được trong 600 s; kid mới thì lỗi 401                                                                                                   |
| 7   | Bot gọi holds 100 lần/phút từ 1 IP                | Từ lần thứ 61 nhận 429                                                                                                                                                   |
| 8   | Người dùng đã đăng xuất dùng lại access token cũ  | Vẫn hợp lệ tới khi hết hạn (900 s), vì không có danh sách thu hồi cho access token. Refresh token thì bị thu hồi                                                         |
| 9   | Kẻ xấu đã vào được mạng nội bộ, gọi thẳng `:3003` | Vẫn phải có JWT hợp lệ. `/v1/internal` của service cần `X-Internal-Key` (so sánh `timingSafeEqual`, ví dụ `services/identity/src/modules/kyc/kyc.controller.ts:108-116`) |

## Cấu hình và con số

| Route                                       | Dev               | Demo         | Nguồn                                       |
| ------------------------------------------- | ----------------- | ------------ | ------------------------------------------- |
| identity                                    | 600/phút/IP       | 120          | `kong.yml:85`; `kong.demo.yml:82`           |
| Các service khác                            | 1200              | 1200         | `kong.yml:94`                               |
| booking holds / checkout / queue join       | 60 / 20 / 30      | 60 / 20 / 30 | `kong.yml:104-125`; `kong.demo.yml:128-142` |
| ai chat / search / organizer / interactions | 20 / 20 / 20 / 60 | như dev      | `kong.yml:169-200`                          |
| Body                                        | 2 MB              |              | `kong.yml:82`                               |
| JWKS cache / cooldown                       | 600 s / 30 s      |              | `jwt-verifier.ts:23-24`                     |
| clockTolerance                              | 5 s               |              | `jwt-verifier.ts:41`                        |
| Access token / refresh token                | 900 s / 7 ngày    |              | identity (file 20)                          |

## Giới hạn

1. Rate limit dùng `policy: local`: chạy nhiều node Kong thì mỗi node đếm riêng. Cần `policy: redis` nếu scale ngang.
2. Rate limit theo IP: người dùng sau cùng NAT bị tính chung quota.
3. Kong không xóa header `X-User-Id` từ client. Không service nào đọc header này nên hiện chưa có lỗ hổng, nhưng nên xóa để phòng thủ nhiều lớp.
4. Access token không thu hồi được trước hạn.
5. `kong.prod.yml` mới chỉ có hạ tầng (T-207), chưa có route nghiệp vụ. Demo dùng `kong.demo.yml`.

## Câu hỏi

**Cơ bản**

1. ⭐ Kong làm gì trong Ventix? → Tóm tắt.
2. ⭐ Vì sao Kong không verify JWT? → OSS không lấy được JWKS, và chọn verify ở từng service để có phòng thủ nhiều lớp.
3. DB-less là gì? → Cấu hình nằm trong file khai báo, không cần DB riêng cho Kong; dễ quản lý bằng git.
4. Rate limit của từng route nóng là bao nhiêu? → Bảng cấu hình.

**Đào sâu** 5. ⭐ Vì sao RS256 mà không HS256? → Với HS256, mọi service giữ khóa bí mật nên service nào cũng tự ký được token. Với RS256, chỉ identity giữ khóa riêng, các service khác chỉ cần khóa công khai. 6. Admission token lại dùng HS256, mâu thuẫn không? → Không. Admission token chỉ do booking ký và chỉ booking verify, nên một khóa chung trong cùng service là đủ và nhanh hơn. 7. Đứng sau Cloudflare Tunnel thì IP của người dùng lấy từ đâu? → `CF-Connecting-IP`, và chỉ tin header này khi request đến từ IP của cloudflared (`KONG_TRUSTED_IPS`). Nếu tin mọi nguồn thì kẻ xấu tự đặt header để né rate limit. 8. Làm sao chặn `/internal` mà không chặn nhầm `/internal-x`? → Regex và route không gắn service. Thêm `X-Internal-Key` ở tầng service.

**Bẫy** 9. ⭐ "Kong sập thì sao?" → Mất cửa vào, nên toàn hệ thống không truy cập được. Đây là điểm chết duy nhất trên 1 máy; prod cần ≥2 node Kong sau một load balancer. 10. "Gọi thẳng service bỏ qua Kong được không?" → Ở prod các cổng không được publish ra host (`docker-compose.apps.yml`: "No host ports"). Kể cả gọi được thì vẫn cần JWT. 11. "Đăng xuất rồi token còn dùng được?" → Có, tối đa 15 phút. Đánh đổi để không phải tra DB ở mọi request.

## Tự kiểm tra

- [ ] Vẽ đường đi của một request từ trình duyệt tới booking và kể từng plugin chạy theo thứ tự.
- [ ] Nói lý do chọn verify ở service.
- [ ] Giải thích cấu hình `KONG_TRUSTED_IPS` và `KONG_REAL_IP_HEADER`.
