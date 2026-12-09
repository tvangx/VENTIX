export type CircuitState = "closed" | "open" | "half_open";

export interface CircuitBreakerOptions {
  /** Số lỗi liên tiếp để mở mạch. */
  failureThreshold: number;
  /** Thời gian mở mạch trước khi cho một lượt thử (half-open). */
  cooldownMs: number;
  now?: () => number;
}

/**
 * Circuit breaker trong tiến trình (một instance ai-service; không cần chia sẻ trạng thái).
 * Half-open chỉ cho đúng MỘT lượt thử chạy cùng lúc; lượt khác bị từ chối như khi mở.
 */
export class CircuitBreaker {
  private failures = 0;
  private openedAt: number | null = null;
  private trialInFlight = false;
  private readonly now: () => number;

  constructor(private readonly options: CircuitBreakerOptions) {
    this.now = options.now ?? Date.now;
  }

  get state(): CircuitState {
    if (this.openedAt === null) return "closed";
    return this.now() - this.openedAt >= this.options.cooldownMs ? "half_open" : "open";
  }

  /** Trả true nếu được gọi. Ở half-open, lượt được phép giữ "vé thử" tới khi báo kết quả. */
  tryAcquire(): boolean {
    const state = this.state;
    if (state === "closed") return true;
    if (state === "open" || this.trialInFlight) return false;
    this.trialInFlight = true;
    return true;
  }

  onSuccess(): void {
    this.failures = 0;
    this.openedAt = null;
    this.trialInFlight = false;
  }

  onFailure(): void {
    if (this.trialInFlight || this.openedAt !== null) {
      // Lượt thử half-open thất bại: mở lại mạch và đếm lại thời gian chờ.
      this.trialInFlight = false;
      this.openedAt = this.now();
      return;
    }
    this.failures += 1;
    if (this.failures >= this.options.failureThreshold) this.openedAt = this.now();
  }

  /** Lượt đã lấy vé nhưng không gọi nhà cung cấp (ví dụ hết ngân sách): trả vé, không tính lỗi. */
  release(): void {
    this.trialInFlight = false;
  }
}
