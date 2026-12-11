import { ProblemException } from "@ticketing/common";
import type { FeedbackValue, PgChatStore } from "./chat.repository";

export const FEEDBACK_RATINGS = ["up", "down"] as const;
export type FeedbackRating = (typeof FEEDBACK_RATINGS)[number];

/** `new` = tin nhắn chưa có đánh giá; `switch` = đổi từ giá trị ngược lại (đổi ý). */
export type FeedbackChange = "new" | "switch";

export interface FeedbackMetricsSink {
  /**
   * Chỉ gọi khi giá trị thực sự đổi (gửi lại cùng giá trị không đếm lần hai). Tách `change` để
   * dashboard tính được số đánh giá ĐANG LƯU: 👍 ròng = up − down{switch}, tổng = Σ{new}.
   */
  feedback(rating: FeedbackRating, change: FeedbackChange): void;
}

const VALUE: Record<FeedbackRating, FeedbackValue> = { up: 1, down: -1 };

/** 👍/👎 cho câu trả lời của trợ lý (AI-12, F16). Idempotent: đặt giá trị, không cộng dồn. */
export class ChatFeedbackService {
  constructor(
    private readonly store: Pick<PgChatStore, "setFeedback">,
    private readonly metrics?: FeedbackMetricsSink,
  ) {}

  async rate(input: {
    messageId: string;
    sessionId: string;
    userId: string | null;
    rating: FeedbackRating;
  }): Promise<void> {
    const value = VALUE[input.rating];
    const result = await this.store.setFeedback({ ...input, value });
    if (!result) {
      throw new ProblemException(
        "CHAT_MESSAGE_NOT_FOUND",
        404,
        "No assistant message with this id in an active session of the caller",
      );
    }
    if (result.previous === value) return;
    this.metrics?.feedback(input.rating, result.previous === null ? "new" : "switch");
  }
}
