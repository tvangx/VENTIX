# Run report — Issue #106 (phần web): vị trí, hình dạng và kéo thả sơ đồ

- **Ngày:** 2026-12-03 · **Agent/IDE:** Claude Code · **Nhánh:** `feat/web-106-seat-map-placement`
- **Trạng thái:** Hoàn thành phần web của mục 1 và 2; mục 3 (ảnh nền) mới có phía trình duyệt, chờ server.
- Phần event-service: [ISSUE-106](ISSUE-106.md) (PR #113, đã merge).

## 1. Đã làm

- Viewer (V-202) vẽ theo `canvas`/`stage`/`position`; layout không có vị trí vẫn tự xếp vòng cung. Khóa ghế không đổi.
- Wizard (V-203): trình kéo thả (dời, đổi cỡ, xoay, kéo đỉnh đa giác), hình mẫu, xoay/lật, ô nhập số cho bàn phím, tự đặt vị trí, bỏ vị trí.
- Lưới bắt dính (bật/tắt) và cảnh báo hình chồng lấn.
- Dùng lại sơ đồ của sự kiện khác, có bước ghép hạng vé.
- Ảnh nền để vẽ theo, chỉ nằm trong trình duyệt.

## 2. Quyết định

| Quyết định                               | Lý do                                                                   |
| ---------------------------------------- | ----------------------------------------------------------------------- |
| Chồng lấn chỉ cảnh báo, không chặn lưu   | Server không kiểm chồng lấn (PR #113); có sơ đồ cố ý đặt khu chồng nhau |
| Không bắt dính khi đổi cỡ hình đang xoay | Cạnh hình xoay không song song với lưới nên bắt dính làm méo hình       |

## 3. Kiểm chứng

Web: `lint`, `typecheck`, `build` pass; `test` 250/250; `format:check` toàn repo pass. Ngoài test tự động, đã thử trên Chrome với API mock: kéo, đổi cỡ, kéo đỉnh đều rơi vào vạch lưới; kéo khu đứng lên sân khấu thì hiện cảnh báo; tắt lưới thì kéo tự do.

**Chưa kiểm chứng:** với event-service thật; trên màn hình cảm ứng.

## 4. Việc theo sau

- **Sơn/Tuấn:** trường `background` và endpoint upload ảnh sơ đồ (mục 3 của #106). Vì vậy PR web không đóng #106.
- #115 (sửa từng ghế), #116 (bản nháp từ ảnh).
