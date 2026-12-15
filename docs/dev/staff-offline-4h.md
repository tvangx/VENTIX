# Hướng dẫn: cho máy soát vé chạy offline tối đa 4 giờ

- **Người làm:** Vũ. Ngày viết: 2026-12-14
- **Trạng thái:** đã áp dụng vào nhánh `feat/merch-pickup-qr` ngày 2026-12-14. Mục 4 ghi lại các thay đổi đã làm.
- **Phạm vi:** `services/ticket` (cấu hình) và `apps/staff-pwa`

## 1. Vấn đề

Máy soát vé đã soát được khi mất mạng, nhưng chỉ trong 5 đến 10 phút. Sau đó máy từ chối mọi vé, kể cả vé thật.

Lý do: máy dùng **gói vé** tải sẵn (danh sách vé của cổng kèm secret từng vé), và gói chỉ có hạn 10 phút.

## 2. Cách hoạt động

Mỗi vé có một secret. Server dùng secret tạo mã trong QR, máy soát vé dùng cùng secret đó tính lại mã. Hai mã khớp thì cho vào.

```
CÒN MẠNG    App tự tải gói vé mỗi 5 phút  →  lưu mã hóa trên máy, hạn 4 giờ tính lại từ đầu
            Quét vé  →  hỏi server

MẤT MẠNG    Quét vé  →  tính TOTP(secret, giờ) trên máy  →  so với mã trong QR
            Khớp     →  ghi lượt vào xuống máy rồi mới báo "Mời vào"

CÓ MẠNG LẠI Tải gói mới + gửi các lượt đã ghi  →  server báo vé trùng (nếu có)
```

Hạn 4 giờ là hạn của **gói vé trên máy**. Vé của khách không hết hạn theo, và QR vẫn đổi mỗi 30 giây.

## 3. Thay đổi gì

|                                    | Trước                 | Sau                                              |
| ---------------------------------- | --------------------- | ------------------------------------------------ |
| Hạn gói vé                         | 10 phút, trần 30 phút | 4 giờ, trần 8 giờ                                |
| Chu kỳ tải lại                     | Nửa hạn gói           | 5 phút, hoặc nửa hạn nếu gói ngắn hơn 10 phút    |
| Offline gặp vé máy chưa có dữ liệu | "Không hợp lệ"        | "Chưa xác minh được", mời tới quầy hỗ trợ        |
| Màn hình quét                      | Còn bao nhiêu phút    | Thêm giờ cập nhật gói và trạng thái đang offline |

Định dạng QR, API, Kafka và database **không đổi**.

> Phải làm cả hai phần cùng lúc. Nếu chỉ tăng hạn gói, app sẽ 2 giờ mới tải lại một lần và dữ liệu rất cũ.

## 4. Các bước

Các thay đổi đang nằm trên `feat/merch-pickup-qr`. Nếu muốn tách PR riêng, merge nhánh đó trước rồi tạo nhánh mới từ `main`:

```bash
git switch main && git pull --ff-only
git switch -c feat/ticket-offline-4h
```

### Bước 1: `services/ticket`, tăng hạn gói

`src/config/env.schema.ts`

```diff
-    TICKET_PACKAGE_TTL_SECONDS: z.coerce.number().int().min(60).max(1800).default(600),
+    TICKET_PACKAGE_TTL_SECONDS: z.coerce.number().int().min(60).max(28800).default(14400),
```

`.env.example`

```diff
-TICKET_PACKAGE_TTL_SECONDS=600
+TICKET_PACKAGE_TTL_SECONDS=14400
```

Các file compose không đặt biến này nên sẽ dùng mặc định mới. Nếu file `.env` trên máy bạn hoặc trên server có dòng `TICKET_PACKAGE_TTL_SECONDS=600` thì phải sửa, vì nó đè lên mặc định.

`src/config/env.schema.spec.ts`

```diff
-    expect(env.TICKET_PACKAGE_TTL_SECONDS).toBe(600);
+    expect(env.TICKET_PACKAGE_TTL_SECONDS).toBe(14400);
-    for (const value of [0, 59, 1801, 1.5])
+    for (const value of [0, 59, 28801, 1.5])
```

`test/integration/gates.int-spec.ts`

```diff
-    expect(Date.parse(first.body.expires_at) - Date.parse(first.body.issued_at)).toBe(600000);
+    expect(Date.parse(first.body.expires_at) - Date.parse(first.body.issued_at)).toBe(14_400_000);
```

Không phải sửa phần đồng bộ. Server nhận các lượt quét có thời gian nằm trong hạn gói, nên hạn mới tự áp dụng.

### Bước 2: `apps/staff-pwa/src/lib/ticket-package.ts`, chu kỳ tải và cách ghi thời gian

Thêm ngay trước hàm `downloadPackage`:

```ts
const REFRESH_MS = 5 * 60_000;

/** Bao lâu thì tải lại gói: 5 phút, hoặc nửa hạn dùng nếu gói ngắn hơn. */
export const refreshDelay = (pkg: TicketPackage) =>
  Math.min(REFRESH_MS, (Date.parse(pkg.expires_at) - Date.parse(pkg.issued_at)) / 2);

/** Thời gian còn soát được khi mất mạng, ví dụ "3 giờ 40 phút". */
export function formatMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} phút`;
  return rest === 0 ? `${hours} giờ` : `${hours} giờ ${rest} phút`;
}
```

### Bước 3: `apps/staff-pwa/src/lib/check-in.ts`, kết quả "chưa xác minh được"

```diff
 export type CheckInResult =
-  { status: "ACCEPTED" | "USED"; at: string } | { status: "INVALID"; reason: string };
+  | { status: "ACCEPTED" | "USED"; at: string }
+  | { status: "INVALID" | "UNVERIFIED"; reason: string };
```

```diff
-  if (!ticket) {
+  // Máy không có mã bí mật hiện hành của vé nên không kết luận được: có thể vé vừa mua hoặc vừa sang
+  // tên, cũng có thể vé thuộc cổng khác, đã dùng hoặc đã hoàn tiền. Không cho vào, chuyển quầy hỗ trợ.
+  if (!ticket || qr.secret_version > ticket.secret_version) {
     return {
-      status: "INVALID",
-      reason:
-        "Vé không có trong gói của cổng này. Vé có thể thuộc cổng khác, đã dùng ở máy khác hoặc đã hoàn tiền.",
+      status: "UNVERIFIED",
+      reason: "Máy đang soát ngoại tuyến và chưa có dữ liệu của vé này. Mời khách tới quầy hỗ trợ.",
     };
   }
```

`secret_version` trong QR **lớn hơn** trên máy nghĩa là vé có thể vừa được bán lại và máy chưa cập nhật. **Nhỏ hơn** là QR của chủ cũ, vẫn báo không hợp lệ như trước.

### Bước 4: `apps/staff-pwa/src/pages/scan-result.tsx`, màn hình kết quả

Thêm vào `LOOK`, trước `INVALID`:

```ts
  UNVERIFIED: {
    tone: "bg-tier-1 text-tier-1-foreground",
    stamp: ["CHƯA", "RÕ"],
    title: "Chưa xác minh được",
  },
```

Trong hàm `detail`:

```diff
-  if (result.status === "INVALID") return result.reason;
+  if ("reason" in result) return result.reason;
```

### Bước 5: `apps/staff-pwa/src/pages/scan-page.tsx`, dùng chu kỳ mới và hiện trạng thái

Import thêm `formatMinutes` và `refreshDelay` từ `../lib/ticket-package`. Trong `usePackage`:

```diff
     refetchInterval: ({ state: { data, status } }) =>
-      data && status === "success"
-        ? (Date.parse(data.expires_at) - Date.parse(data.issued_at)) / 2
-        : RETRY_MS,
+      data && status === "success" ? refreshDelay(data) : RETRY_MS,
```

Thay dòng "Gói có … vé":

```diff
-          <p className="m-0 text-sm">
-            Gói có {pkg?.tickets.length ?? 0} vé, soát được khi mất mạng thêm {minutesLeft} phút.
-          </p>
+          {pkg ? (
+            <p className="m-0 text-sm">
+              Gói có {pkg.tickets.length} vé, cập nhật lúc{" "}
+              {new Date(pkg.issued_at).toLocaleTimeString("vi-VN")}.{" "}
+              {online
+                ? `Nếu mất mạng vẫn soát được ${formatMinutes(minutesLeft)}.`
+                : `Đang soát ngoại tuyến, còn ${formatMinutes(minutesLeft)}.`}
+            </p>
+          ) : null}
```

Sửa chú thích trên `usePackage` thành "tự tải lại định kỳ khi có mạng".

### Bước 6: bản mock và test

`src/mocks/backend.ts`, để bản mock giống server thật:

```diff
-const PACKAGE_TTL_MS = 60 * 60 * 1000;
+const PACKAGE_TTL_MS = 4 * 60 * 60 * 1000;
```

`src/lib/check-in.spec.ts`: import thêm `formatMinutes` và `refreshDelay`, bỏ dòng `["a ticket outside the package", …]` khỏi nhóm "rejects %s", rồi thêm:

```ts
it.each([
  ["a ticket outside the package", 2, "ticket-9"],
  ["a ticket resold after the download", 3, "ticket-1"],
])("sends %s to the help desk without admitting it", async (_name, version, id) => {
  const code = qr(await totp(SECRET, NOW), version, id);
  expect(await checkIn(vault, pkg, code)).toMatchObject({ status: "UNVERIFIED" });
  expect(await vault.listScans()).toEqual([]);
});

it("refreshes every 5 minutes, or at half life for shorter packages", () => {
  const lasting = (ms: number) => ({ ...pkg, expires_at: new Date(NOW + ms).toISOString() });
  expect(refreshDelay(lasting(4 * 3_600_000))).toBe(300_000);
  expect(refreshDelay(lasting(60_000))).toBe(30_000);
});

it("formats the remaining offline time", () => {
  expect([45, 240, 220].map(formatMinutes)).toEqual(["45 phút", "4 giờ", "3 giờ 40 phút"]);
});
```

### Bước 7: cập nhật tài liệu

- `services/ticket/README.md`: "mặc định 600, khoảng 60–1800" thành "mặc định 14400, khoảng 60–28800".
- `docs/adr/0015-staff-verification-packages.md`: sửa TTL, ghi ngày và lý do đổi.
- `docs/adr/0007-offline-checkin-plan-a.md`: ADR này ghi "TTL ngắn" và 600 giây, cần thêm ghi chú đổi sang 4 giờ.

## 5. Kiểm tra

```bash
pnpm --filter @ticketing/staff-pwa lint
pnpm --filter @ticketing/staff-pwa build      # gồm cả typecheck
pnpm --filter @ticketing/staff-pwa test
pnpm --filter @ticketing/ticket lint
pnpm --filter @ticketing/ticket typecheck
pnpm --filter @ticketing/ticket test
pnpm --filter @ticketing/ticket test:int      # cần Docker
```

Code ở mục 4 (Bước 1 đến 6) đã được chạy thử ngày 2026-12-14 trên một bản sao của nhánh `feat/merch-pickup-qr`:

| Lệnh                          | Kết quả                        |
| ----------------------------- | ------------------------------ |
| staff: lint, build, test      | Đạt, 25/25 test                |
| ticket: lint, typecheck, test | Đạt, 40/40 test                |
| ticket: `test:int`            | **Chưa chạy**, Docker chưa bật |
| Thử tay trên điện thoại       | **Chưa làm**                   |

### Thử tay với bản mock

Chạy `pnpm --filter @ticketing/staff-pwa android:run`, đăng nhập theo `apps/staff-pwa/README.md`.

1. Chọn cổng khi còn mạng. Màn hình ghi "Nếu mất mạng vẫn soát được 4 giờ".
2. Bật chế độ máy bay. Màn hình đổi sang "Đang soát ngoại tuyến, còn …".
3. Chờ **hơn 10 phút**, quét một vé hợp lệ: phải báo "Mời vào".
4. Quét lại vé đó: phải báo "Vé đã dùng".
5. Quét vé của cổng khác: phải báo "Chưa xác minh được".
6. Tắt rồi mở lại app, nhập PIN: vẫn soát được.
7. Tắt chế độ máy bay: số "Chờ đồng bộ" về 0.

> App Android hiện **chỉ có bản mock, chưa nối backend thật**. Bước thử này kiểm tra được app, chưa kiểm tra được app với `ticket-service`. Muốn dùng ở sự kiện thật thì phải làm thêm bản nối backend.

## 6. Giới hạn còn lại

| Tình huống khi máy offline                     | Kết quả                              |
| ---------------------------------------------- | ------------------------------------ |
| Vé đã vào ở máy khác sau lần cập nhật cuối     | Vẫn cho vào, đồng bộ mới báo trùng   |
| Vé vừa hoàn tiền, khách còn QR chưa hết hạn    | Vẫn cho vào                          |
| Chủ cũ của vé vừa bán lại, còn QR chưa hết hạn | Vẫn cho vào                          |
| Vé vừa mua hoặc người mua lại vé               | Chuyển quầy hỗ trợ                   |
| Điện thoại khách cũng mất mạng                 | Không có QR mới. Việc khác, chưa làm |
| Offline quá 4 giờ                              | Từ chối mọi vé                       |

Khi vận hành:

- Mở app và chọn cổng **khi còn mạng**. Đổi cổng cũng cần mạng.
- Để app mở ở màn hình quét. Khi app bị ẩn, việc tải lại có thể tạm dừng.
- Mỗi vé chỉ vào đúng một cổng, và nên có 4G dự phòng.
- Đồng bộ xong mới gỡ phân công của nhân viên, nếu không server sẽ từ chối các lượt còn lại.
- Mất máy thì gỡ phân công ngay. Gói đã tải vẫn nằm trong máy đến hết hạn, có mã hóa bằng PIN.

## 7. Vì sao không dùng master key

Cách khác là `secret = HMAC(master_key, ticket_id)` và để máy soát giữ `master_key`. Lúc quét kết quả như nhau, nhưng:

- Lộ một máy là giả được mọi vé dùng khóa đó. Hiện tại chỉ lộ vé của một cổng.
- Vé bán lại vẫn giữ secret cũ, trừ khi thêm `secret_version` vào công thức.
- Vẫn phải tải danh sách vé để biết vé nào đã hoàn tiền hoặc thuộc cổng khác.

ADR-0007 đã xem xét và loại cách này (phương án B).

## 8. Trước khi merge

- Hạn 4 giờ là đánh đổi bảo mật và làm khác ADR-0007, ADR-0015. Cần Tuấn đồng ý, và ghi rõ trong PR.
- Nên chốt thêm: có ngừng bán lại và hoàn vé trước giờ diễn không, và trước bao lâu.
