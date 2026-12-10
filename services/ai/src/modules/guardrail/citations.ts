/**
 * Hậu kiểm trích nguồn của câu trả lời LLM (AI-06): mỗi nhãn `[Sx]` phải trỏ tới một đoạn tài liệu
 * đã đưa vào ngữ cảnh. Nhãn lạ là dấu hiệu ảo giác hoặc bị điều khiển, nên câu trả lời bị bỏ.
 */

/** `[S1]`, `[S1, S3]`, `[s2; S4]` (không phân biệt hoa thường). */
const CITATION_GROUP = /\[\s*(S\d+(?:\s*[,;]\s*S\d+)*)\s*\]/gi;

export interface CitationCheck {
  /** Nhãn hợp lệ, không trùng, theo thứ tự xuất hiện. */
  cited: string[];
  /** Nhãn không nằm trong tập được phép. */
  invalid: string[];
}

export function extractCitations(answer: string, allowed: ReadonlySet<string>): CitationCheck {
  const cited: string[] = [];
  const invalid: string[] = [];
  for (const match of answer.matchAll(CITATION_GROUP)) {
    for (const raw of (match[1] ?? "").split(/[,;]/)) {
      const label = raw.trim().toUpperCase();
      const bucket = allowed.has(label) ? cited : invalid;
      if (!bucket.includes(label)) bucket.push(label);
    }
  }
  return { cited, invalid };
}
