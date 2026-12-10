# ai service

Nền tảng AI dùng chung cho gợi ý (UC-06) và trợ lý RAG (UC-16). Đọc trước:

- [ADR-0026](../../docs/adr/0026-ai-approach.md): các quyết định đã chốt;
- [AI_PLAN.md](../../docs/agent/AI_PLAN.md): đặc tả task và quy ước riêng cho code AI (§10).

Cổng dev **3010**. Qua Kong: `/api/ai`.

## Kiến trúc (AI-01)

| Thành phần          | File                                    | Ghi chú                                                                                                                          |
| ------------------- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `LlmClient`         | `src/modules/llm/llm-client.ts`         | Che PII ngay tại client → `ResilientExecutor` → adapter `GeminiLlmProvider` hoặc `MockLlmProvider`. Không bao giờ truyền `tools` |
| `ResilientExecutor` | `src/modules/llm/resilient-executor.ts` | Kiểm trần token/ngày (UTC, đọc `llm_usage`) → circuit breaker → timeout → ghi `llm_usage`. Không log prompt hay câu trả lời      |
| `BudgetLedger`      | `src/modules/llm/budget-ledger.ts`      | Sổ giữ chỗ ngân sách DÙNG CHUNG cho LLM và embedding (một trần `LLM_DAILY_TOKEN_BUDGET`); giả định một instance                  |
| `Embedder`          | `src/modules/embedding/embedder.ts`     | `gemini-embedding-2`, 768 chiều, chuẩn hóa L2; Mock cho ra vector cố định theo nội dung. Sai số chiều được tính là lỗi           |
| Guardrail           | `src/modules/guardrail/pii.ts`          | `maskPii`: email, hộ chiếu, SĐT Việt Nam, CCCD/CMND (che theo cụm chữ số), họ tên đi sau cụm dẫn. Xem giới hạn ở đầu file        |
| `AI_ENABLED`        | `src/modules/ai-core/ai-switch.ts`      | Khi tắt: mọi `/v1/*` trả 503 `AI_DEGRADED` kèm `Retry-After`. `/health/*` và `/metrics` không bị ảnh hưởng                       |
| Lỗi AI              | `src/modules/llm/llm.errors.ts`         | Mọi lỗi LLM/embedding là `AiDegradedError`, tức 503 `AI_DEGRADED` kèm `reason`; không bao giờ thành 500                          |

**Cơ sở dữ liệu `ai_db`:**

- Nằm trên container **`postgres-ai`** riêng, image `pgvector/pgvector:pg16` ghim digest; cổng host 5433.
- Schema: `prisma/schema.prisma`. Migration được sửa tay: thêm HNSW cosine, cột `tsv` sinh tự động có chỉ mục GIN, các ràng buộc CHECK, outbox/inbox.
- Code runtime truy vấn bằng `pg`. Prisma chỉ dùng cho schema và migration.
- Extension `vector` không "trusted", nên phải do superuser tạo trong script init (`infra/postgres/ai-init`).

## Ingest dữ liệu (AI-02)

Hai consumer Inbox (`src/modules/ingest/ingest.service.ts`) giữ `items` và `interactions` đồng bộ. Ghi `processed_events` và handler nằm trong cùng một transaction. Message sai schema hoặc hết `AI_INGEST_MAX_ATTEMPTS` lượt thử thì vào `<topic>.dlq`.

| Consumer (group)     | Topic             | Message                               | Việc                                                                                                                                                                                                             |
| -------------------- | ----------------- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ai-event-lifecycle` | `event.lifecycle` | `EventApproved` v1/v2, `EventUpdated` | Gọi `GET /api/event/v1/events/:id` và `GET /api/merch/v1/products?event_id=` qua Kong (`CATALOG_BASE_URL`), rồi upsert item EVENT và MERCH. Bản có `event_version` cũ hơn bị bỏ qua. Catalog trả 404 thì ẩn item |
|                      |                   | `EventCancelled` v1/v2                | Ẩn sự kiện và merch của nó, đặt `metadata.cancelled=true`. Đây là trạng thái cuối: message đến sau không làm hiện lại                                                                                            |
| `ai-booking-orders`  | `booking.orders`  | `OrderConfirmed`                      | Ghi tương tác `PURCHASE` cho item sự kiện và cho product merch (tra theo `metadata.sku_ids`). Unique `(order_id, item_id)` chặn ghi trùng                                                                        |

- Nội dung đổi thì xóa `embedding` để AI-03 tính lại.
- Consumer chỉ log id và loại message, không log nội dung hay số tiền.
- Ingest chạy cả khi `AI_ENABLED=false`, để dữ liệu không bị lệch. Đặt `AI_INGEST_ENABLED=false` để tắt hẳn ingest. Khi `NODE_ENV=test`, ingest mặc định tắt.
- Dữ liệu catalog có nhãn (nghệ sĩ Wikidata, persona, seed sự kiện): xem [`data/README.md`](data/README.md).

## Chạy local

```bash
make up                                        # từ thư mục gốc; gồm postgres-ai + migrate ai_db
cp services/ai/.env.example services/ai/.env   # không commit .env
pnpm --filter @ticketing/ai dev
curl localhost:3010/health/ready
curl localhost:8000/api/ai/v1/status           # qua Kong
```

**Chế độ provider:**

- Mặc định `LLM_PROVIDER=mock`: không gọi mạng, không cần khóa. Test, CI và load test luôn dùng mock; khi `NODE_ENV=test` mà chọn provider khác, env schema từ chối.
- Dùng Gemini thật: đặt `LLM_PROVIDER=gemini` và **một** trong hai biến sau trong `.env` (không commit):
  - `GEMINI_API_KEY`;
  - `GEMINI_API_KEY_FILE`: đường dẫn tới file chứa khóa.

Kiểm tra khóa thật (người giữ khóa tự chạy):

```bash
LLM_PROVIDER=gemini GEMINI_API_KEY_FILE=/path/to/gemini.key pnpm --filter @ticketing/ai smoke:llm
```

Lệnh này chỉ in model, số token, độ trễ và số chiều embedding. Nó không in khóa, prompt hay câu trả lời, và không ghi DB.

## Lệnh

| Lệnh                      | Việc                                                                |
| ------------------------- | ------------------------------------------------------------------- |
| `dev` / `build` / `start` | chạy watch / biên dịch / chạy bản build                             |
| `lint` / `typecheck`      | ESLint / tsc                                                        |
| `test`                    | unit (`src/**/*.spec.ts`), chỉ dùng Mock                            |
| `test:int`                | integration, Testcontainers với image pgvector đã ghim (cần Docker) |
| `test:conc`               | concurrency (`test/concurrency/*.conc-spec.ts`)                     |
| `openapi:export`          | ghi `openapi.json` (commit file này)                                |
| `smoke:llm`               | gọi Gemini thật một lần (cần khóa; không chạy trong CI)             |
| `prisma:migrate:create`   | `prisma migrate dev --create-only --name <mô_tả>`, rồi sửa SQL      |

## Metric

Ngoài `http_server_request_duration_seconds`:

- `ai_provider_calls_total{provider,purpose,status,reason}`;
- `ai_provider_tokens_total{provider,direction}`;
- `ai_provider_latency_seconds{provider,purpose}`;
- `ai_pii_masked_total{kind}`;
- `ai_ingest_messages_total{consumer,result}`.

Nhãn chỉ nhận giá trị hữu hạn. Không public `/metrics` (Kong đã chặn).
