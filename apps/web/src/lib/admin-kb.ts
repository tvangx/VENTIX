import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { AI_PREFIX } from "@/lib/ai/client";
import { createServiceClient, toProblem } from "@/lib/api";
import type { components, paths as AiPaths } from "@/lib/api/generated/ai";
import { useAccount } from "@/lib/auth/account";
import { apiClient } from "@/lib/http/client";
import { allPages } from "@/lib/organizer/api";

// Client quản trị kho tri thức dùng chung `apiClient` để tự làm mới access token trong phiên Admin
// (lỗi 503/AI_DEGRADED không kích hoạt refresh vì interceptor chỉ xử lý 401) và không bị giới hạn
// timeout ngắn khi reindex toàn bộ kho tri thức.
const aiAdminApi = createServiceClient<AiPaths>(apiClient, AI_PREFIX);

export type KbDocumentSummary = components["schemas"]["KbDocumentSummary"];
export type KbDocumentDetail = components["schemas"]["KbDocumentDetail"];
export type KbDocumentBody = components["schemas"]["KbDocumentBody"];
export type KbPutResponse = components["schemas"]["KbPutResponse"];
export type KbIndexResult = components["schemas"]["KbIndexResultDto"];

export const KB_SOURCE_PATTERN = /^[a-z0-9][a-z0-9-]{1,63}$/;
export const KB_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const KB_TITLE_MAX = 200;
export const KB_SOURCE_URL_MAX = 500;
export const KB_CONTENT_MAX = 50_000;

/** Gợi ý nhãn nguồn (`source`) hợp lệ từ tiêu đề tiếng Việt hoặc tên tệp. */
export function slugifyKbSource(input: string): string {
  const cleaned = input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/g, "");
  return cleaned;
}

/** Ước lượng số đoạn (chunk) theo đúng quy ước tách mục `## ` và độ dài 1.200 ký tự của backend. */
export function estimateKbChunkCount(content: string): number {
  const trimmed = content.trim();
  if (!trimmed) return 0;
  const sections = trimmed.split(/\n(?=##\s+)/).filter((part) => part.trim().length > 0);
  let count = 0;
  for (const section of sections) {
    const clean = section.trim();
    if (clean.length <= 1200) {
      count += 1;
    } else {
      count += Math.max(1, Math.ceil(clean.length / 1200));
    }
  }
  return count;
}

/** Toàn bộ tài liệu trong kho tri thức, sắp đang hoạt động trước rồi mới cập nhật trước. */
export function useKbDocuments() {
  const account = useAccount();
  return useQuery({
    queryKey: ["admin", account, "kb", "documents"],
    staleTime: 0,
    queryFn: async () => {
      const items = await allPages((cursor) =>
        aiAdminApi.get("/v1/admin/kb/documents", { query: { cursor, limit: 100 } }),
      );
      return [...items].sort((a, b) => {
        if (a.status !== b.status) return a.status === "ACTIVE" ? -1 : 1;
        return b.updated_at.localeCompare(a.updated_at);
      });
    },
  });
}

/** Chi tiết 1 tài liệu (kèm nội dung Markdown đầy đủ) khi mở xem hoặc chỉnh sửa. */
export function useKbDocument(id: string | null) {
  const account = useAccount();
  return useQuery({
    queryKey: ["admin", account, "kb", "document", id],
    enabled: Boolean(id),
    staleTime: 0,
    queryFn: () =>
      aiAdminApi.get("/v1/admin/kb/documents/{id}", {
        path: { id: id! },
      }),
  });
}

/** Tạo mới hoặc cập nhật tài liệu KB (PUT idempotent) rồi tự lập chỉ mục ở backend. */
export function useSaveKbDocument() {
  const queryClient = useQueryClient();
  const account = useAccount();
  return useMutation({
    mutationFn: (input: { id: string; body: KbDocumentBody }) =>
      aiAdminApi.put("/v1/admin/kb/documents/{id}", {
        path: { id: input.id },
        body: input.body,
      }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["admin", account, "kb"] }),
  });
}

/** Lưu trữ tài liệu (`ARCHIVED`) và xóa toàn bộ chunk đã lập chỉ mục. */
export function useArchiveKbDocument() {
  const queryClient = useQueryClient();
  const account = useAccount();
  return useMutation({
    mutationFn: (id: string) =>
      aiAdminApi.delete("/v1/admin/kb/documents/{id}", {
        path: { id },
      }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["admin", account, "kb"] }),
  });
}

/** Lập lại chỉ mục và tạo vector cho 1 tài liệu hoặc toàn bộ tài liệu đang `ACTIVE`. */
export function useReindexKb() {
  const queryClient = useQueryClient();
  const account = useAccount();
  return useMutation({
    mutationFn: (documentId?: string) =>
      aiAdminApi.post("/v1/admin/kb/reindex", {
        query: documentId ? { document_id: documentId } : undefined,
      }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["admin", account, "kb"] }),
  });
}

/** Diễn giải ngắn mã lỗi embedding trả trong `index.embedding_error`. */
export function embeddingErrorLabel(reason: string): string {
  switch (reason) {
    case "AI_DISABLED":
      return "dịch vụ AI đang tắt";
    case "LLM_BUDGET_EXCEEDED":
      return "đã hết hạn mức token trong ngày";
    case "LLM_CIRCUIT_OPEN":
      return "bộ ngắt mạch nhà cung cấp AI đang mở";
    case "LLM_TIMEOUT":
      return "quá thời gian chờ nhà cung cấp AI";
    case "LLM_RATE_LIMITED":
      return "vượt giới hạn tốc độ gọi API AI";
    default:
      return reason;
  }
}

/** Câu báo lỗi dễ hiểu cho thao tác quản trị KB (`problem+json` từ `ai-service`). */
export function kbErrorMessage(error: unknown): string {
  const problem = toProblem(error);
  if (problem?.code === "AI_DEGRADED" || problem?.status === 503) {
    return "Dịch vụ AI hiện đang tắt hoặc tạm thời không khả dụng (503). Hãy kiểm tra cấu hình AI_ENABLED.";
  }
  if (problem?.code === "KB_DOCUMENT_NOT_FOUND" || problem?.status === 404) {
    return "Không tìm thấy tài liệu trong kho tri thức.";
  }
  if (problem?.status === 400 || problem?.status === 422) {
    return "Dữ liệu tài liệu chưa hợp lệ. Hãy kiểm tra tiêu đề, mã nguồn (chữ thường/số/gạch ngang) và nội dung.";
  }
  if (problem?.status === 403) {
    return "Bạn không có quyền quản trị kho tri thức (cần vai trò ADMIN).";
  }
  if (problem?.status === 429) {
    return "Bạn thao tác hơi nhanh, vui lòng thử lại sau ít phút.";
  }
  if (isAxiosError(error) && !error.response) {
    return "Không kết nối được tới dịch vụ AI. Hãy kiểm tra dịch vụ đang chạy.";
  }
  return "Chưa thực hiện được thao tác với kho tri thức. Vui lòng thử lại.";
}
