import axios, { isAxiosError, type AxiosInstance } from "axios";
import type { components, paths as AiPaths } from "@/lib/api/generated/ai";
import { createServiceClient } from "@/lib/api/typed-client";
import { useAuthStore } from "@/lib/http/auth-store";
import { API_BASE_URL } from "@/lib/http/client";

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

export const aiApi = createServiceClient<AiPaths>(aiHttp(AI_WIDGET_TIMEOUT_MS), AI_PREFIX);
const aiChatApi = createServiceClient<AiPaths>(aiHttp(AI_CHAT_TIMEOUT_MS), AI_PREFIX);
const aiChatGuestApi = createServiceClient<AiPaths>(aiHttp(AI_CHAT_TIMEOUT_MS, false), AI_PREFIX);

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
): Promise<ChatResponse> {
  const body = { question, ...(sessionId ? { session_id: sessionId } : {}) };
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
