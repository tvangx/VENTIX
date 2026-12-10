import type { EvalInteraction } from "./types";

export interface LeaveLastOutSplit {
  /** Tương tác dùng để huấn luyện: mọi mục trừ mục cuối của người dùng có ít nhất 2 item. */
  train: EvalInteraction[];
  /** Mục giữ lại (item cuối cùng theo thời gian) của từng người dùng. */
  targets: Map<string, string>;
}

/**
 * Leave-last-out theo thời gian. Mỗi người dùng chỉ giữ lần đầu gặp mỗi item (gợi ý luôn loại item
 * đã tương tác, nên mục lặp lại không bao giờ trúng). Người dùng có ≥ 2 item khác nhau: item cuối
 * là mục giữ lại, phần còn lại vào train. Người dùng chỉ có 1 item: toàn bộ vào train.
 * Gọi lại trên `train` để có tập validation tách riêng khỏi mục test (AI_PLAN §8).
 */
export function leaveLastOut(interactions: EvalInteraction[]): LeaveLastOutSplit {
  const byUser = new Map<string, EvalInteraction[]>();
  // sort ổn định: cùng ts thì giữ thứ tự đầu vào.
  const ordered = [...interactions].sort((a, b) => a.ts - b.ts);
  for (const event of ordered) {
    const list = byUser.get(event.userId) ?? [];
    if (!list.some((seen) => seen.itemId === event.itemId)) list.push(event);
    byUser.set(event.userId, list);
  }
  const train: EvalInteraction[] = [];
  const targets = new Map<string, string>();
  for (const [userId, list] of byUser) {
    if (list.length >= 2) {
      const last = list[list.length - 1] as EvalInteraction;
      targets.set(userId, last.itemId);
      train.push(...list.slice(0, -1));
    } else {
      train.push(...list);
    }
  }
  return { train, targets };
}

/** Lịch sử item theo thứ tự thời gian của từng người dùng (đầu vào đã bỏ trùng bởi `leaveLastOut`). */
export function historiesOf(train: EvalInteraction[]): Map<string, string[]> {
  const histories = new Map<string, string[]>();
  for (const { userId, itemId } of [...train].sort((a, b) => a.ts - b.ts)) {
    const list = histories.get(userId) ?? [];
    list.push(itemId);
    histories.set(userId, list);
  }
  return histories;
}
