import { Inject, Injectable } from "@nestjs/common";
import { ProblemException } from "@ticketing/common";
import { z } from "zod";
import { ENV } from "../app.tokens";
import type { Env } from "../config/env.schema";

const TIMEOUT_MS = 2000;
const MAX_PAGES = 10;
const GatePage = z.object({
  items: z.array(z.object({ event_id: z.string() })),
  next_cursor: z.string().nullable(),
});

/**
 * Nhân viên chỉ phát merch cho sự kiện được phân công cổng. Phân công nằm ở ticket-service, nên hỏi
 * API `gates/me` sẵn có bằng chính token của nhân viên.
 */
@Injectable()
export class StaffGatesClient {
  constructor(@Inject(ENV) private readonly env: Pick<Env, "TICKET_INTERNAL_URL">) {}

  async assertAssigned(eventId: string, authorization: string): Promise<void> {
    let cursor: string | null = null;
    for (let i = 0; i < MAX_PAGES; i += 1) {
      const page = await this.page(authorization, cursor);
      if (page.items.some((gate) => gate.event_id.toLowerCase() === eventId.toLowerCase())) return;
      cursor = page.next_cursor;
      if (!cursor) break;
    }
    throw new ProblemException(
      "EVENT_NOT_ASSIGNED",
      403,
      "Bạn không được phân công ở sự kiện của đơn này",
    );
  }

  private async page(authorization: string, cursor: string | null) {
    const url = new URL("/v1/gates/me?limit=100", this.env.TICKET_INTERNAL_URL);
    if (cursor) url.searchParams.set("cursor", cursor);
    try {
      const response = await fetch(url, {
        headers: { Authorization: authorization },
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.ok) return GatePage.parse(await response.json());
    } catch {
      // Lỗi mạng hoặc phản hồi lạ: báo chung bên dưới.
    }
    throw new ProblemException(
      "ASSIGNMENT_UNAVAILABLE",
      503,
      "Không kiểm tra được phân công, thử lại sau",
    );
  }
}
