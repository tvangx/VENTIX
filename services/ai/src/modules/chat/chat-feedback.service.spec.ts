import { ProblemException } from "@ticketing/common";
import {
  ChatFeedbackService,
  type FeedbackChange,
  type FeedbackRating,
} from "./chat-feedback.service";
import type { FeedbackValue } from "./chat.repository";

describe("ChatFeedbackService", () => {
  const base = {
    messageId: "11111111-1111-4111-8111-111111111111",
    sessionId: "22222222-2222-4222-8222-222222222222",
    userId: null,
  };

  function makeHarness(initial: FeedbackValue | null = null, found = true) {
    let current = initial;
    const events: Array<{ rating: FeedbackRating; change: FeedbackChange }> = [];
    const store = {
      setFeedback: jest.fn(async ({ value }: { value: FeedbackValue | null }) => {
        if (!found) return null;
        const previous = current;
        current = value;
        return { previous };
      }),
    };
    const metrics = {
      feedback: (rating: FeedbackRating, change: FeedbackChange) => {
        events.push({ rating, change });
      },
    };
    return {
      service: new ChatFeedbackService(store, metrics),
      events,
      getCurrent: () => current,
    };
  }

  it("emits new, switch and clear transitions accurately and ignores idempotent repeats", async () => {
    const h = makeHarness(null);

    await h.service.rate({ ...base, rating: "up" });
    await h.service.rate({ ...base, rating: "up" });
    await h.service.rate({ ...base, rating: "down" });
    await h.service.rate({ ...base, rating: null });
    await h.service.rate({ ...base, rating: null });
    await h.service.rate({ ...base, rating: "up" });
    await h.service.rate({ ...base, rating: null });

    expect(h.getCurrent()).toBeNull();
    expect(h.events).toEqual([
      { rating: "up", change: "new" },
      { rating: "down", change: "switch" },
      { rating: "down", change: "clear" },
      { rating: "up", change: "new" },
      { rating: "up", change: "clear" },
    ]);
  });

  it("throws 404 CHAT_MESSAGE_NOT_FOUND when store returns null", async () => {
    const h = makeHarness(null, false);
    const error = await h.service.rate({ ...base, rating: null }).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(ProblemException);
    expect((error as ProblemException).code).toBe("CHAT_MESSAGE_NOT_FOUND");
    expect((error as ProblemException).getStatus()).toBe(404);
    expect(h.events).toEqual([]);
  });
});
