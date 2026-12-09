-- AI-01 lần chạy 2 (sửa theo review). Migration mới; không sửa 20261210090000_ai_foundation.

-- #4: tài liệu FAQ mặc định KHÔNG tin cậy; chỉ nội dung do admin duyệt mới bật trusted = true.
ALTER TABLE "faq_documents" ALTER COLUMN "trusted" SET DEFAULT false;

-- Nit: anonymous_id là định danh ngẫu nhiên phía client, không phải PII (không email/sđt).
ALTER TABLE "interactions"
    ADD CONSTRAINT "interactions_anonymous_id_format_chk"
    CHECK ("anonymous_id" IS NULL OR "anonymous_id" ~ '^[A-Za-z0-9_-]{8,64}$');

-- Nit: purpose là nhãn ngắn (danh sách giá trị kiểm ở tầng ứng dụng: AI_PURPOSES).
ALTER TABLE "llm_usage"
    ADD CONSTRAINT "llm_usage_purpose_format_chk"
    CHECK ("purpose" ~ '^[a-z][a-z0-9-]{1,31}$');
