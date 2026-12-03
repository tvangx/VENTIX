# Run report — Issue #117 OpenAPI placement của seat map lệch kiểm tra server

- **Ngày:** 2026-12-02 · **Agent/IDE:** Claude Code · **Nhánh:** `fix/event-issue117-openapi-placement` · **PR:** chưa mở
- **Trạng thái:** Hoàn thành (chờ push và review)

## 1. Kiểm tra điều kiện (Bước 0)

- Issue [#117](https://github.com/tvangx/VENTIX/issues/117). Phụ thuộc PR #113 đã merge.
- Spec đủ rõ: issue nêu sẵn cách sửa. Chỉ sửa mô tả OpenAPI cho khớp hành vi hiện có, không đổi dữ liệu và kiểm tra của server.

## 2. Kế hoạch (viết TRƯỚC khi code)

- `organizer.dto.ts`: tách `SeatMapPlacementDto` thành `SeatMapBoxPlacementDto` và `SeatMapPolygonPlacementDto`; `stage`/`position` là `oneOf` hai schema; `rotation` không bắt buộc, không có `default`.
- `seat-maps.controller.ts`: khai báo hai model bổ sung cho Swagger.
- Sinh lại `services/event/openapi.json` và `apps/web/src/lib/api/generated/event.d.ts` (vùng của Vũ, chỉ file sinh tự động).
- Test: unit sinh tài liệu OpenAPI từ controller thật và đối chiếu với `parseSeatMapLayout`.
- Rủi ro: tên schema trong OpenAPI đổi (`SeatMapPlacementDto` không còn), client sinh từ OpenAPI đổi kiểu.
- `payment.d.ts` đã lệch sẵn trên `main` (`gen:api:check` fail trước khi sửa); không đụng tới.

## 3. Đã làm

- Hai schema tách biệt, đều `additionalProperties: false`, khớp `z.union([boxPlacement, polygonPlacement])`.
- Bổ sung `maximum: 10000` cho tọa độ và kích thước (server đã kiểm sẵn).
- Sinh lại OpenAPI của event và `event.d.ts`: `rotation?: number`, `stage`/`position` là union.

## 4. Quyết định và lệch so với spec

| Quyết định                                       | Lý do                                                                                                           | Tác động                                 |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `@ApiSchema` nhận hằng có `additionalProperties` | Kiểu của `@nestjs/swagger` 8.1.1 chỉ khai `name`, `description`; runtime vẫn chép trường này, không cần ép kiểu | Có test giữ hành vi khi nâng thư viện    |
| Chưa sửa phép ép kiểu ở web                      | Chỗ ép kiểu nằm ở nhánh `feat/web-v204-seat-map-placement` chưa đẩy lên, `main` không có                        | Vũ bỏ ép kiểu sau khi cập nhật từ `main` |

## 5. Kiểm chứng (kết quả THẬT)

| Lệnh                                             | Kết quả                                                                                                                                    |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Test mới chạy trước khi sửa                      | 5 fail, 2 pass (đúng kỳ vọng)                                                                                                              |
| `pnpm --filter @ticketing/event lint`            | pass                                                                                                                                       |
| `pnpm --filter @ticketing/event typecheck`       | pass                                                                                                                                       |
| `pnpm --filter @ticketing/event test`            | 79 test pass, 8 suite                                                                                                                      |
| `pnpm --filter @ticketing/event test:int`        | lần đầu 64/71 pass, 7 fail vì `No such image: testcontainers/ryuk:0.11.0` (Docker vừa bật, image chưa có); chạy lại 2 suite đó: 15/15 pass |
| `pnpm --filter @ticketing/event test:conc`       | 4 test pass, 2 suite                                                                                                                       |
| `pnpm --filter @ticketing/web typecheck`, `lint` | pass                                                                                                                                       |
| `pnpm --filter @ticketing/web test`              | 198 test pass, 18 file                                                                                                                     |
| `pnpm format:check && pnpm build`                | pass, 16/16 task                                                                                                                           |

Chạy bằng Node 20.20.1 và pnpm 9.15.9 qua `npx`.

**Không chạy được / chưa kiểm chứng:** `lint`, `test` toàn repo; CI trên GitHub.

## 6. Tự review

- [x] Concurrency, idempotency, outbox: đường ghi seat map không đổi.
- [x] Bảo mật: kiểm tra input vẫn do zod `.strict()`, không đổi.
- [x] Env: không có biến mới. Log/metric: không đổi.
- [x] Không còn `any`/`console.log`/TODO.

## 7. Tài liệu đã cập nhật

README event-service (mục S-202), `openapi.json`, SON_STATUS.md. Không đổi schema DB.

## 8. Thay đổi hợp đồng / thư viện mới

- Hợp đồng: **CONTRACT CHANGE (chỉ mô tả OpenAPI event)**: `SeatMapPlacementDto` thay bằng `SeatMapBoxPlacementDto` và `SeatMapPolygonPlacementDto`. Hành vi server, DB, Kafka không đổi.
- Thư viện mới: không.

## 9. Việc theo sau

- `payment.d.ts` trên `main` lệch OpenAPI của payment: cần sửa riêng.
- Publish chỉ so **tập** hạng vé SEATED trong sơ đồ, không so **số ghế** với `capacity` (`publishSeatMap`), trong khi `apps/web/src/lib/organizer/readiness.ts` và #116 mô tả server chặn lệch số. Cần chốt trước #115.
