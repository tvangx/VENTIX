import { Inject, Injectable } from "@nestjs/common";
import { ProblemException } from "@ticketing/common";
import { z } from "zod";
import { ENV } from "../../app.tokens";
import { Env } from "../../config/env.schema";

const stateSchema = z.object({
  order_id: z.string().uuid(),
  tickets: z.array(
    z.object({ ticket_id: z.string().uuid(), state: z.enum(["LISTED", "TRANSFERRED"]) }),
  ),
});

/**
 * Chặn hoàn tiền đơn gốc khi vé của đơn đã/đang được bán lại (B-02). Payment không có dữ liệu vé, nên hỏi
 * ticket-service qua API nội bộ (ADR-0010). Lỗi mạng hoặc phản hồi lạ → từ chối (fail closed), không hoàn tiền mù.
 */
@Injectable()
export class ResaleRefundGuard {
  constructor(@Inject(ENV) private readonly env: Env) {}

  async assertRefundable(orderId: string): Promise<void> {
    if (!this.env.INTERNAL_API_KEY)
      throw new ProblemException(
        "REFUND_CHECK_UNAVAILABLE",
        503,
        "Chưa cấu hình khóa nội bộ để kiểm tra vé bán lại; chưa thể hoàn tiền",
      );
    let state: z.infer<typeof stateSchema>;
    try {
      const response = await fetch(
        new URL(`/v1/internal/orders/${orderId}/resale-state`, this.env.TICKET_SERVICE_URL),
        {
          headers: { "X-Internal-Key": this.env.INTERNAL_API_KEY },
          redirect: "error",
          signal: AbortSignal.timeout(this.env.TICKET_LOOKUP_TIMEOUT_MS),
        },
      );
      if (!response.ok) throw new Error(`ticket-service ${response.status}`);
      state = stateSchema.parse(await response.json());
    } catch {
      throw new ProblemException(
        "REFUND_CHECK_UNAVAILABLE",
        503,
        "Không kiểm tra được vé bán lại của đơn này; hãy thử lại sau",
      );
    }
    if (state.order_id !== orderId.toLowerCase())
      throw new ProblemException(
        "REFUND_CHECK_UNAVAILABLE",
        503,
        "Phản hồi kiểm tra vé không khớp đơn",
      );
    if (state.tickets.length === 0) return;
    const sold = state.tickets.filter((t) => t.state === "TRANSFERRED").length;
    throw new ProblemException(
      "REFUND_BLOCKED_RESOLD_TICKET",
      409,
      sold > 0
        ? `Không thể hoàn tiền đơn này: ${sold} vé đã được bán lại cho người khác. Hoàn tiền đơn gốc sẽ thu hồi vé của người mua lại.`
        : "Không thể hoàn tiền đơn này: có vé đang được đăng bán lại. Hãy để người bán gỡ tin đăng rồi hoàn tiền lại.",
    );
  }
}
