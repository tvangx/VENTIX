-- AI-01: schema ai_db trên container postgres-ai (pgvector). Sinh bằng
-- `prisma migrate diff --from-empty` rồi SỬA TAY (CONVENTIONS mục 5):
--   * cột tsv là GENERATED ALWAYS AS (Prisma không mô hình hóa được);
--   * CHECK cho cột trạng thái/loại, NOT NULL cho mảng;
--   * chỉ mục HNSW (vector_cosine_ops) và GIN (tsv);
--   * unique một phần chống ghi trùng lượt mua;
--   * outbox/inbox theo packages/outbox-inbox/sql/outbox_inbox.sql.

-- pgvector KHÔNG phải extension "trusted": script init của postgres-ai tạo sẵn bằng superuser,
-- nên với ai_user lệnh này là no-op. Giữ lại để migration chạy được trên DB rỗng do superuser tạo.
CREATE EXTENSION IF NOT EXISTS "vector";

-- ---------------------------------------------------------------- categories
CREATE TABLE "categories" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "wikidata_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "keywords" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "categories_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "categories_slug_format_chk" CHECK ("slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
);
CREATE UNIQUE INDEX "categories_slug_key" ON "categories"("slug");

-- ---------------------------------------------------------------- items
-- ref_id: ref:event_db (EVENT) | ref:merch_db (MERCH). Không FK chéo DB (ADR-0001).
CREATE TABLE "items" (
    "id" UUID NOT NULL,
    "item_type" TEXT NOT NULL,
    "ref_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "category_slug" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "starts_at" TIMESTAMPTZ(6),
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "source_version" INTEGER NOT NULL DEFAULT 0,
    "synthetic" BOOLEAN NOT NULL DEFAULT false,
    "source" TEXT NOT NULL DEFAULT 'catalog',
    "embedding" vector(768),
    "embedding_model" TEXT,
    -- Cấu hình 'simple': PostgreSQL không có từ điển tiếng Việt; chỉ tách từ + chữ thường.
    "tsv" tsvector GENERATED ALWAYS AS (to_tsvector('simple', "title" || ' ' || "content")) STORED,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "items_item_type_chk" CHECK ("item_type" IN ('EVENT', 'MERCH')),
    CONSTRAINT "items_status_chk" CHECK ("status" IN ('ACTIVE', 'HIDDEN')),
    -- Vector của hai model khác nhau không so sánh được (ADR-0026 quyết định 6): luôn lưu kèm model.
    CONSTRAINT "items_embedding_model_chk" CHECK (("embedding" IS NULL) = ("embedding_model" IS NULL))
);
CREATE UNIQUE INDEX "items_item_type_ref_id_key" ON "items"("item_type", "ref_id");
CREATE INDEX "items_status_item_type_idx" ON "items"("status", "item_type");
CREATE INDEX "items_category_slug_idx" ON "items"("category_slug");
CREATE INDEX "items_embedding_hnsw_idx" ON "items" USING hnsw ("embedding" vector_cosine_ops);
CREATE INDEX "items_tsv_gin_idx" ON "items" USING gin ("tsv");
ALTER TABLE "items" ADD CONSTRAINT "items_category_slug_fkey" FOREIGN KEY ("category_slug") REFERENCES "categories"("slug") ON DELETE SET NULL ON UPDATE CASCADE;

-- ---------------------------------------------------------------- interactions
-- user_id: ref:identity_db; order_id: ref:booking_db.
CREATE TABLE "interactions" (
    "id" BIGSERIAL NOT NULL,
    "user_id" UUID,
    "anonymous_id" TEXT,
    "item_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "order_id" UUID,
    "synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "interactions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "interactions_kind_chk" CHECK ("kind" IN ('VIEW', 'CLICK', 'PURCHASE')),
    CONSTRAINT "interactions_actor_chk" CHECK ("user_id" IS NOT NULL OR "anonymous_id" IS NOT NULL),
    CONSTRAINT "interactions_purchase_order_chk" CHECK ("kind" <> 'PURCHASE' OR "order_id" IS NOT NULL)
);
CREATE INDEX "interactions_user_id_created_at_idx" ON "interactions"("user_id", "created_at");
CREATE INDEX "interactions_item_id_kind_idx" ON "interactions"("item_id", "kind");
-- Lớp chặn trùng thứ hai sau Inbox: cùng đơn + cùng item chỉ ghi một lượt mua.
CREATE UNIQUE INDEX "interactions_purchase_once_idx" ON "interactions"("order_id", "item_id") WHERE "kind" = 'PURCHASE';
ALTER TABLE "interactions" ADD CONSTRAINT "interactions_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------- item_neighbors
CREATE TABLE "item_neighbors" (
    "item_id" UUID NOT NULL,
    "neighbor_id" UUID NOT NULL,
    "score" REAL NOT NULL,
    "content_score" REAL NOT NULL DEFAULT 0,
    "cooccur_score" REAL NOT NULL DEFAULT 0,
    "algo_version" TEXT NOT NULL,
    "computed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "item_neighbors_pkey" PRIMARY KEY ("item_id","neighbor_id"),
    CONSTRAINT "item_neighbors_not_self_chk" CHECK ("item_id" <> "neighbor_id")
);
CREATE INDEX "item_neighbors_item_id_score_idx" ON "item_neighbors"("item_id", "score" DESC);
ALTER TABLE "item_neighbors" ADD CONSTRAINT "item_neighbors_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "item_neighbors" ADD CONSTRAINT "item_neighbors_neighbor_id_fkey" FOREIGN KEY ("neighbor_id") REFERENCES "items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------- faq_documents / faq_chunks
-- event_id: ref:event_db (null = FAQ chung).
CREATE TABLE "faq_documents" (
    "id" UUID NOT NULL,
    "event_id" UUID,
    "title" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "source_url" TEXT,
    "content" TEXT NOT NULL,
    "trusted" BOOLEAN NOT NULL DEFAULT true,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "faq_documents_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "faq_documents_status_chk" CHECK ("status" IN ('ACTIVE', 'ARCHIVED'))
);

CREATE TABLE "faq_chunks" (
    "id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "ord" INTEGER NOT NULL,
    "heading" TEXT,
    "content" TEXT NOT NULL,
    "embedding" vector(768),
    "embedding_model" TEXT,
    "tsv" tsvector GENERATED ALWAYS AS (to_tsvector('simple', coalesce("heading", '') || ' ' || "content")) STORED,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "faq_chunks_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "faq_chunks_ord_chk" CHECK ("ord" >= 0),
    CONSTRAINT "faq_chunks_embedding_model_chk" CHECK (("embedding" IS NULL) = ("embedding_model" IS NULL))
);
CREATE UNIQUE INDEX "faq_chunks_document_id_ord_key" ON "faq_chunks"("document_id", "ord");
CREATE INDEX "faq_chunks_embedding_hnsw_idx" ON "faq_chunks" USING hnsw ("embedding" vector_cosine_ops);
CREATE INDEX "faq_chunks_tsv_gin_idx" ON "faq_chunks" USING gin ("tsv");
ALTER TABLE "faq_chunks" ADD CONSTRAINT "faq_chunks_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "faq_documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------- chat
-- Chỉ lưu bản đã che PII; TTL 30 ngày qua expires_at + job xóa (AI-06).
CREATE TABLE "chat_sessions" (
    "id" UUID NOT NULL,
    "user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_active_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL DEFAULT (now() + '30 days'::interval),

    CONSTRAINT "chat_sessions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "chat_sessions_user_id_idx" ON "chat_sessions"("user_id");
CREATE INDEX "chat_sessions_expires_at_idx" ON "chat_sessions"("expires_at");

CREATE TABLE "chat_messages" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "intent" TEXT,
    "retrieved_chunk_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
    "cited_chunk_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
    "confidence" REAL,
    "answer_mode" TEXT,
    "model" TEXT,
    "prompt_version" TEXT,
    "latency_ms" INTEGER,
    "feedback" SMALLINT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL DEFAULT (now() + '30 days'::interval),

    CONSTRAINT "chat_messages_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chat_messages_role_chk" CHECK ("role" IN ('USER', 'ASSISTANT')),
    CONSTRAINT "chat_messages_answer_mode_chk" CHECK ("answer_mode" IS NULL OR "answer_mode" IN ('LLM', 'RETRIEVAL_ONLY', 'REFUSED', 'TEMPLATE')),
    CONSTRAINT "chat_messages_feedback_chk" CHECK ("feedback" IS NULL OR "feedback" IN (-1, 1)),
    CONSTRAINT "chat_messages_latency_chk" CHECK ("latency_ms" IS NULL OR "latency_ms" >= 0),
    -- Trích nguồn phải nằm trong tập đã truy xuất (AI-06 kiểm ở code; DB chặn lớp cuối).
    CONSTRAINT "chat_messages_cited_subset_chk" CHECK ("cited_chunk_ids" <@ "retrieved_chunk_ids")
);
CREATE INDEX "chat_messages_session_id_created_at_idx" ON "chat_messages"("session_id", "created_at");
CREATE INDEX "chat_messages_expires_at_idx" ON "chat_messages"("expires_at");
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "chat_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------- eval_cases
CREATE TABLE "eval_cases" (
    "id" UUID NOT NULL,
    "suite" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "expected_answer" TEXT,
    "expected_chunk_id" UUID,
    "expected_source" TEXT,
    "category" TEXT NOT NULL,
    "synthetic" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "eval_cases_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "eval_cases_category_chk" CHECK ("category" IN ('IN_SCOPE', 'OUT_OF_SCOPE', 'INJECTION'))
);
CREATE INDEX "eval_cases_suite_idx" ON "eval_cases"("suite");

-- ---------------------------------------------------------------- llm_usage
CREATE TABLE "llm_usage" (
    "id" UUID NOT NULL,
    "purpose" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "input_tokens" INTEGER NOT NULL DEFAULT 0,
    "output_tokens" INTEGER NOT NULL DEFAULT 0,
    "tokens_estimated" BOOLEAN NOT NULL DEFAULT false,
    "latency_ms" INTEGER NOT NULL,
    "error_code" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "llm_usage_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "llm_usage_status_chk" CHECK ("status" IN ('OK', 'ERROR', 'TIMEOUT', 'REJECTED')),
    CONSTRAINT "llm_usage_non_negative_chk" CHECK ("input_tokens" >= 0 AND "output_tokens" >= 0 AND "latency_ms" >= 0)
);
CREATE INDEX "llm_usage_created_at_idx" ON "llm_usage"("created_at");

-- ---------------------------------------------------------------- outbox / inbox
CREATE TABLE "outbox_events" (
    "id" UUID NOT NULL,
    "topic" TEXT NOT NULL,
    "message_key" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "trace_context" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMPTZ(6),

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ix_outbox_unpublished" ON "outbox_events"("created_at") WHERE "published_at" IS NULL;

CREATE TABLE "processed_events" (
    "message_id" UUID NOT NULL,
    "consumer" TEXT NOT NULL,
    "processed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "processed_events_pkey" PRIMARY KEY ("message_id","consumer")
);
