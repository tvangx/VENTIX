import { ProblemException } from "@ticketing/common";
import type { FeedbackValue, PgChatStore } from "./chat.repository";

export const FEEDBACK_RATINGS = ["up", "down"] as const;
export type FeedbackRating = (typeof FEEDBACK_RATINGS)[number];

/**
 * `new` = tin nhắn chưa có đánh giá;
 * `switch` = đổi từ giá trị ngược lại (đổi ý);
 * `clear` = gỡ đánh giá hiện có về null (`rating` là giá trị vừa bị gỡ để trừ đúng trên dashboard).
 */
export type FeedbackChange = "new" | "switch" | "clear";

export interface FeedbackMetricsSink {
  /**
   * Chỉ gọi khi giá trị thực sự đổi (gửi lại cùng giá trị không đếm lần hai). Tách `change` để
   * dashboard tính được số đánh giá ĐANG LƯU:
   * 👍 ròng = up{new|switch} − down{switch} − up{clear}, tổng = Σ{new} − Σ{clear}.
   */
  feedback(rating: FeedbackRating, change: FeedbackChange): void;
}

const VALUE: Record<FeedbackRating, FeedbackValue> = { up: 1, down: -1 };

/** 👍/👎 (hoặc null để bỏ chọn) cho câu trả lời của trợ lý (AI-12, F16). Idempotent. */
export class ChatFeedbackService {
  constructor(
    private readonly store: Pick<PgChatStore, "setFeedback">,
    private readonly metrics?: FeedbackMetricsSink,
  ) {}

  async rate(input: {
    messageId: string;
    sessionId: string;
    userId: string | null;
    rating: FeedbackRating | null;
  }): Promise<void> {
    const value = input.rating === null ? null : VALUE[input.rating];
    const result = await this.store.setFeedback({ ...input, value });
    if (!result) {
      throw new ProblemException(
        "CHAT_MESSAGE_NOT_FOUND",
        404,
        "No assistant message with this id in an active session of the caller",
      );
    }
    if (result.previous === value) return;
    if (input.rating === null) {
      const cleared: FeedbackRating = result.previous === 1 ? "up" : "down";
      this.metrics?.feedback(cleared, "clear");
      return;
    }
    this.metrics?.feedback(input.rating, result.previous === null ? "new" : "switch");
  }
}
