import { Inject, Injectable } from "@nestjs/common";
import { ProblemException } from "@ticketing/common";
import { ENV } from "../app.tokens";
import type { Env } from "../config/env.schema";

const TIMEOUT_MS = 2000;

/**
 * Xác minh sự kiện thuộc Organizer đang gọi. merch không được đọc event_db, nên hỏi API Organizer
 * sẵn có của event-service bằng chính token của người gọi: event-service tự lọc theo tenant.
 */
@Injectable()
export class EventOwnershipClient {
  constructor(@Inject(ENV) private readonly env: Pick<Env, "EVENT_INTERNAL_URL">) {}

  async assertOwned(eventId: string, authorization: string): Promise<void> {
    const status = await this.request(eventId, authorization);
    if (status === 200) return;
    if (status === 404) {
      throw new ProblemException("EVENT_NOT_FOUND", 404, "Không tìm thấy sự kiện trong tenant");
    }
    throw new ProblemException(
      "EVENT_UNAVAILABLE",
      503,
      "Không xác minh được sự kiện, thử lại sau",
    );
  }

  private async request(eventId: string, authorization: string): Promise<number | null> {
    try {
      const response = await fetch(
        new URL(`/v1/organizer/events/${eventId}`, this.env.EVENT_INTERNAL_URL),
        {
          headers: { Authorization: authorization },
          redirect: "error",
          signal: AbortSignal.timeout(TIMEOUT_MS),
        },
      );
      await response.body?.cancel();
      return response.status;
    } catch {
      return null;
    }
  }
}
