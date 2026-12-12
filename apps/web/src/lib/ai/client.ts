import axios, { isAxiosError, type AxiosInstance } from "axios";
import type { components, paths as AiPaths } from "@/lib/api/generated/ai";
import { createServiceClient } from "@/lib/api/typed-client";
import { useAuthStore } from "@/lib/http/auth-store";
import { API_BASE_URL } from "@/lib/http/client";
import { exchangeTenantToken, useTenantStore } from "@/lib/organizer/tenant";

// Client riêng cho ai-service (ADR-0026 quyết định 9): KHÔNG gắn interceptor refresh của apiClient,
// để lỗi của AI (401, 503, timeout) không bao giờ xoay phiên hay đưa người dùng về trang đăng nhập.
// Có access token thì gửi kèm (chat cần biết đã đăng nhập; lượt xem gắn với tài khoản).

/** Tiền tố route Kong của ai-service (infra/kong/kong.yml, strip_path). */
export const AI_PREFIX = "/ai";
/** Widget gợi ý chờ tối đa khoảng 1 giây rồi ẩn, không chặn trang (ADR-0026 quyết định 9). */
export const AI_WIDGET_TIMEOUT_MS = 1000;
/** Chat chờ LLM (backend LLM_TIMEOUT_MS mặc định 8 giây, có retry); quá thì hiện FAQ dự phòng. */
export const AI_CHAT_TIMEOUT_MS = 20_000;

function aiHttp(timeout: number, withAuth = true): AxiosInstance {
  const http = axios.create({ baseURL: API_BASE_URL, timeout });
  if (!withAuth) return http;
  http.interceptors.request.use((config) => {
    const token = useAuthStore.getState().accessToken;
    if (token) config.headers.set("Authorization", `Bearer ${token}`);
    return config;
  });
  return http;
}

/**
 * Client cho công cụ AI của ban tổ chức (AI-15): ưu tiên token tenant (`useTenantStore`, mang role
 * `ORGANIZER` và `organizer_id` mà ai-service và finance-service kiểm), dự phòng sang token toàn cục
 * (cho ADMIN). Không gắn refresh phiên chính để lỗi AI không bao giờ chuyển trang đăng nhập.
 */
function aiOrganizerHttp(): AxiosInstance {
  const http = axios.create({ baseURL: API_BASE_URL, timeout: AI_CHAT_TIMEOUT_MS });
  http.interceptors.request.use((config) => {
    const token = useTenantStore.getState().token ?? useAuthStore.getState().accessToken;
    if (token) config.headers.set("Authorization", `Bearer ${token}`);
    return config;
  });
  return http;
}

export const aiApi = createServiceClient<AiPaths>(aiHttp(AI_WIDGET_TIMEOUT_MS), AI_PREFIX);
const aiChatApi = createServiceClient<AiPaths>(aiHttp(AI_CHAT_TIMEOUT_MS), AI_PREFIX);
const aiChatGuestApi = createServiceClient<AiPaths>(aiHttp(AI_CHAT_TIMEOUT_MS, false), AI_PREFIX);
/** Nháp mô tả / tóm tắt bán vé (AI-15): cùng thời gian chờ LLM với chat, kèm token tenant organizer. */
const aiOrganizerApi = createServiceClient<AiPaths>(aiOrganizerHttp(), AI_PREFIX);

async function withTenantRetry<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    const organizerId = useTenantStore.getState().organizerId;
    if (!isAxiosError(error) || error.response?.status !== 401 || !organizerId) throw error;
    await exchangeTenantToken(organizerId);
    return call();
  }
}

export type RecommendationItem = components["schemas"]["RecommendationItem"];
export type AiCategory = components["schemas"]["CategoryItem"];
export type ChatResponse = components["schemas"]["ChatResponse"];
export type ChatCitation = components["schemas"]["ChatCitationDto"];
export type ChatLink = components["schemas"]["ChatLinkDto"];

/**
 * Hỏi trợ lý (POST /v1/chat). Access token hết hạn thì 401 (client AI không tự refresh để không tranh
 * xoay refresh token với apiClient): hỏi lại đúng một lần như khách. Câu hỏi cá nhân khi đó nhận
 * `requires_login` kèm link đăng nhập thay vì lỗi.
 */
export async function askAssistant(
  question: string,
  sessionId: string | null,
  eventId?: string | null,
): Promise<ChatResponse> {
  const body = {
    question,
    ...(sessionId ? { session_id: sessionId } : {}),
    ...(eventId ? { event_id: eventId } : {}),
  };
  try {
    return await aiChatApi.post("/v1/chat", { body });
  } catch (error) {
    if (!isAxiosError(error) || error.response?.status !== 401) throw error;
    return aiChatGuestApi.post("/v1/chat", { body });
  }
}

export type FeedbackRating = "up" | "down";

/**
 * 👍/👎 cho một câu trả lời (AI-12). Gửi kèm token như lúc hỏi; token hết hạn (401) thì gửi lại như
 * khách. Gọi lại cùng giá trị là idempotent (PUT). Lỗi do người gọi bỏ qua: đánh giá không chặn chat.
 */
export async function rateAnswer(
  messageId: string,
  sessionId: string,
  rating: FeedbackRating,
): Promise<void> {
  const options = {
    path: { message_id: messageId },
    body: { session_id: sessionId, rating },
  };
  try {
    await aiChatApi.put("/v1/chat/messages/{message_id}/feedback", options);
  } catch (error) {
    if (!isAxiosError(error) || error.response?.status !== 401) throw error;
    await aiChatGuestApi.put("/v1/chat/messages/{message_id}/feedback", options);
  }
}

export type DescriptionDraft = components["schemas"]["DescriptionDraftDto"];
export type SalesSummary = components["schemas"]["SalesSummaryDto"];

/**
 * Nháp mô tả sự kiện (AI-15). Chỉ trả bản nháp, không lưu: organizer tự chọn dùng rồi sửa. LLM lỗi
 * thì backend trả bản mẫu (`mode: "TEMPLATE"`), không phải lỗi.
 */
export function draftEventDescription(body: {
  title: string;
  venue: string;
  category?: string;
}): Promise<DescriptionDraft> {
  return withTenantRetry(() => aiOrganizerApi.post("/v1/organizer/description-draft", { body }));
}

/** Tóm tắt bán vé của một sự kiện (AI-15): finance kiểm quyền bằng chính JWT tenant của organizer. */
export function summarizeEventSales(eventId: string): Promise<SalesSummary> {
  return withTenantRetry(() =>
    aiOrganizerApi.post("/v1/organizer/events/{id}/sales-summary", { path: { id: eventId } }),
  );
}

/** Thông báo gửi dữ liệu tới bên thứ ba cho công cụ của ban tổ chức (ADR-0026 quyết định 7). */
export const ORGANIZER_AI_NOTICE =
  "Dữ liệu dùng để tạo nội dung được gửi tới dịch vụ AI bên thứ ba (Google Gemini); nhà cung cấp " +
  "có thể lưu và dùng nội dung này để cải thiện dịch vụ. Nội dung AI có thể sai: hãy kiểm tra trước khi dùng.";

/** Câu báo lỗi ngắn cho công cụ AI của ban tổ chức (problem+json từ ai-service hoặc finance). */
export function organizerAiErrorMessage(error: unknown): string {
  if (!isAxiosError(error)) return "Chưa tạo được nội dung. Vui lòng thử lại.";
  const status = error.response?.status;
  const body: unknown = error.response?.data;
  const code =
    typeof body === "object" && body !== null && "code" in body ? String(body.code) : null;
  // Lỗi do dữ liệu nhập (400/422), không phải AI hỏng: nói rõ để organizer sửa (review AI-15).
  if (code === "UNKNOWN_CATEGORY") return "Thể loại này chưa được hỗ trợ. Hãy chọn thể loại khác.";
  if (status === 400 || status === 422) {
    return "Tên sự kiện hoặc địa điểm không hợp lệ (tối đa 255 ký tự, không để trống).";
  }
  if (status === 401) return "Phiên đăng nhập đã hết hạn. Hãy tải lại trang rồi thử lại.";
  if (status === 403) return "Bạn không có quyền với sự kiện này.";
  if (status === 404) return "Không tìm thấy sự kiện.";
  if (status === 429) return "Bạn dùng AI hơi nhanh, vui lòng thử lại sau ít phút.";
  return "Tính năng AI tạm thời không khả dụng. Vui lòng thử lại sau.";
}
