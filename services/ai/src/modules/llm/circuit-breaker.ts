export type CircuitState = "closed" | "open" | "half_open";

export interface CircuitBreakerOptions {
  /** Số lỗi nhà cung cấp liên tiếp để mở mạch. */
  failureThreshold: number;
  /** Thời gian mở mạch trước khi cho một lượt thử (half-open). */
  cooldownMs: number;
  now?: () => number;
}

/** Vé được cấp cho một lượt gọi; `trial` = lượt thử duy nhất của half-open. */
export interface CircuitPermit {
  readonly trial: boolean;
}

/**
 * Circuit breaker trong tiến trình (một instance ai-service; không cần chia sẻ trạng thái).
 * - Chỉ lỗi phía nhà cung cấp mới được báo `onFailure` (executor phân loại).
 * - Half-open cho đúng MỘT lượt thử; chỉ lượt thử đó được đóng hoặc mở lại mạch.
 * - Lượt gọi bắt đầu trước khi mạch mở mà thất bại sau đó KHÔNG kéo dài thời gian chờ.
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

  /** Trả vé nếu được gọi, null nếu mạch đang mở (hoặc lượt thử half-open đang chạy). */
  tryAcquire(): CircuitPermit | null {
    const state = this.state;
    if (state === "closed") return { trial: false };
    if (state === "open" || this.trialInFlight) return null;
    this.trialInFlight = true;
    return { trial: true };
  }

  onSuccess(permit: CircuitPermit): void {
    // Mạch đang mở: chỉ lượt thử mới có quyền đóng mạch.
    if (this.openedAt !== null && !permit.trial) return;
    this.failures = 0;
    this.openedAt = null;
    this.trialInFlight = false;
  }

  onFailure(permit: CircuitPermit): void {
    if (permit.trial) {
      // Lượt thử half-open thất bại: mở lại mạch và đếm lại thời gian chờ.
      this.trialInFlight = false;
      this.openedAt = this.now();
      return;
    }
    if (this.openedAt !== null) return; // đã mở bởi lượt khác: không kéo dài cooldown
    this.failures += 1;
    if (this.failures >= this.options.failureThreshold) this.openedAt = this.now();
  }

  /**
   * Kết thúc trung tính: lượt không chứng minh được nhà cung cấp lỗi hay khỏe (bị từ chối vì
   * ngân sách, hoặc 4xx do yêu cầu sai). Trả vé thử nếu đang giữ; không đổi bộ đếm.
   */
  release(permit: CircuitPermit): void {
    if (permit.trial) this.trialInFlight = false;
  }
}
