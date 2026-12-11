import { ProblemException } from "@ticketing/common";
import type { FeedbackValue, PgChatStore } from "./chat.repository";

export const FEEDBACK_RATINGS = ["up", "down"] as const;
export type FeedbackRating = (typeof FEEDBACK_RATINGS)[number];

export interface FeedbackMetricsSink {
  /** Chỉ gọi khi giá trị thực sự đổi (gửi lại cùng giá trị không đếm lần hai). */
  feedback(rating: FeedbackRating): void;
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
    if (result.previous !== value) this.metrics?.feedback(input.rating);
  }
}
