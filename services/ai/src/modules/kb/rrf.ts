/**
 * Hằng số k của Reciprocal Rank Fusion (Cormack, Clarke, Büttcher, SIGIR 2009). k = 60 là giá trị
 * của bài báo gốc; chưa tinh chỉnh vì tập câu nháp quá nhỏ (AI-07 mới có bộ đủ lớn để đo).
 */
export const RRF_K = 60;

export interface FusedItem {
  id: string;
  score: number;
  /** Hạng (từ 1) trong từng danh sách đầu vào; null nếu không có mặt. */
  ranks: (number | null)[];
}

/**
 * Gộp nhiều danh sách đã xếp hạng: score(d) = Σ 1 / (k + rank_i(d)). Chỉ dùng hạng, không dùng
 * điểm gốc, nên không cần chuẩn hóa điểm ts_rank với cosine. Hòa điểm thì giữ thứ tự xuất hiện
 * đầu tiên (danh sách trước, hạng cao trước) để kết quả xác định.
 */
export function fuseRrf(lists: string[][], k = RRF_K): FusedItem[] {
  const fused = new Map<string, FusedItem & { firstSeen: number }>();
  let seen = 0;
  lists.forEach((list, listIdx) => {
    list.forEach((id, idx) => {
      let item = fused.get(id);
      if (!item) {
        item = { id, score: 0, ranks: lists.map(() => null), firstSeen: seen++ };
        fused.set(id, item);
      }
      // Trùng id trong cùng một danh sách: chỉ tính hạng tốt nhất.
      if (item.ranks[listIdx] !== null) return;
      item.ranks[listIdx] = idx + 1;
      item.score += 1 / (k + idx + 1);
    });
  });
  return [...fused.values()]
    .sort((a, b) => b.score - a.score || a.firstSeen - b.firstSeen)
    .map(({ id, score, ranks }) => ({ id, score, ranks }));
}

export interface RetrievalMetrics {
  queries: number;
  hit1: number;
  hit3: number;
  hit5: number;
  /** MRR@10: 1/hạng của đáp án đúng nếu nằm trong top-10, ngược lại 0. */
  mrr10: number;
}

/**
 * hit@k và MRR. Mỗi câu có một tập đáp án chấp nhận được (khóa `document_id#ord`), vì FAQ và tài
 * liệu chính sách có thể cùng trả lời một câu; hạng tính theo đáp án đúng xuất hiện sớm nhất.
 */
export function retrievalMetrics(rankings: string[][], targets: string[][]): RetrievalMetrics {
  if (rankings.length !== targets.length) throw new Error("rankings and targets differ in length");
  let hit1 = 0;
  let hit3 = 0;
  let hit5 = 0;
  let reciprocal = 0;
  rankings.forEach((ranking, i) => {
    const accepted = new Set(targets[i] ?? []);
    const rank = ranking.slice(0, 10).findIndex((key) => accepted.has(key));
    if (rank < 0) return;
    if (rank < 1) hit1 += 1;
    if (rank < 3) hit3 += 1;
    if (rank < 5) hit5 += 1;
    reciprocal += 1 / (rank + 1);
  });
  const n = targets.length;
  return {
    queries: n,
    hit1: n ? hit1 / n : 0,
    hit3: n ? hit3 / n : 0,
    hit5: n ? hit5 / n : 0,
    mrr10: n ? reciprocal / n : 0,
  };
}
