import { startOfUtcDay, UsageStore } from "./usage-store";

export interface BudgetLedgerOptions {
  dailyTokenBudget: number;
  usage: UsageStore;
  now?: () => number;
}

/**
 * Sổ giữ chỗ ngân sách token/ngày, DÙNG CHUNG cho mọi ResilientExecutor trong tiến trình (LLM và
 * embedding cùng một trần LLM_DAILY_TOKEN_BUDGET; review lần chạy 3, N-C).
 *
 * Mức dùng = SUM(llm_usage hôm nay) + chỗ đang giữ + chỗ vừa nhả mà lượt đọc có thể chưa thấy.
 * Lượt đọc DB là ảnh chụp tại một thời điểm; nếu một lượt gọi ghi llm_usage rồi nhả chỗ trong lúc
 * lượt đọc khác đang chạy, ảnh chụp đó có thể thiếu token của lượt kia (review lần chạy 3, N-D).
 * Vì vậy mỗi lần nhả được đánh số thứ tự; lượt đọc bắt đầu ở số `seq` cộng thêm mọi lần nhả có số
 * lớn hơn (đếm trùng tạm thời = an toàn). Lần nhả chỉ bị xóa khi không còn lượt đọc nào cũ hơn nó.
 *
 * Giả định một instance ai-service (như circuit breaker); nhiều instance cần giữ chỗ ở DB/Redis.
 */
export class BudgetLedger {
  private readonly now: () => number;
  private reserved = 0;
  private seq = 0;
  private released: Array<{ seq: number; tokens: number }> = [];
  private readonly activeReads = new Set<{ seq: number }>();

  constructor(private readonly options: BudgetLedgerOptions) {
    this.now = options.now ?? Date.now;
  }

  get budget(): number {
    return this.options.dailyTokenBudget;
  }

  /** Token đang giữ chỗ (để test/metric). */
  get reservedTokens(): number {
    return this.reserved;
  }

  /**
   * Kiểm-và-giữ-chỗ nguyên tử trong tiến trình: so sánh và cộng chạy liền nhau sau await
   * (không xen kẽ). Ném lỗi của UsageStore nếu không đọc được mức dùng (caller đóng an toàn).
   */
  async tryReserve(estimated: number): Promise<boolean> {
    const used = await this.readUsed();
    if (used + this.reserved + estimated > this.options.dailyTokenBudget) return false;
    this.reserved += estimated;
    return true;
  }

  /** Còn trần cho mức dùng + mọi chỗ đang giữ (lượt gọi hiện tại đã nằm trong chỗ giữ). */
  async withinBudget(): Promise<boolean> {
    const used = await this.readUsed();
    return used + this.reserved <= this.options.dailyTokenBudget;
  }

  /** Nhả chỗ SAU khi dòng llm_usage của lượt gọi đã được ghi. */
  release(estimated: number): void {
    this.reserved -= estimated;
    this.seq += 1;
    this.released.push({ seq: this.seq, tokens: estimated });
    this.prune();
  }

  private async readUsed(): Promise<number> {
    const handle = { seq: this.seq };
    this.activeReads.add(handle);
    try {
      const used = await this.options.usage.tokensUsedSince(startOfUtcDay(this.now()));
      let unseen = 0;
      for (const entry of this.released) if (entry.seq > handle.seq) unseen += entry.tokens;
      return used + unseen;
    } finally {
      this.activeReads.delete(handle);
      this.prune();
    }
  }

  /** Lần nhả có số ≤ seq của lượt đọc cũ nhất đang chạy đã nằm trong mọi ảnh chụp sau này. */
  private prune(): void {
    let oldest = this.seq;
    for (const read of this.activeReads) oldest = Math.min(oldest, read.seq);
    if (this.released.length > 0 && this.released[0].seq <= oldest) {
      this.released = this.released.filter((entry) => entry.seq > oldest);
    }
  }
}
