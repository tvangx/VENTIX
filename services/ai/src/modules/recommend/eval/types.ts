/** Kiểu dữ liệu chung của đánh giá offline (AI-04). Không có PII: id là id persona/khách ẩn danh. */

export interface EvalItem {
  id: string;
  /** Văn bản nội dung đưa vào TF-IDF (giống `items.content` ở production). */
  text: string;
}

export interface EvalInteraction {
  userId: string;
  itemId: string;
  /** Khóa thứ tự thời gian (ms, hoặc số hóa đơn với UCI). Bằng nhau thì giữ thứ tự đầu vào. */
  ts: number;
}

export interface EvalDataset {
  name: string;
  /** `true` với dữ liệu tổng hợp (AI_PLAN §10): báo cáo không trình bày như dữ liệu thật. */
  synthetic: boolean;
  /** Seed sinh dữ liệu; `null` với dữ liệu thật (UCI). */
  seed: number | null;
  items: EvalItem[];
  interactions: EvalInteraction[];
}
