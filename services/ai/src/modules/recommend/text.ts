/**
 * TF-IDF tiếng Việt cho gợi ý "tương tự" (AI-03, F3). Tiếng Việt viết tách âm tiết bằng dấu cách,
 * nên token là âm tiết; thêm bigram âm tiết để giữ từ ghép ("nhạc trẻ", "dân ca").
 */

/** Chuẩn hóa NFC + chữ thường: "Nhạc" (NFD) và "nhạc" (NFC) là cùng một token. */
export function normalizeText(text: string): string {
  return text.normalize("NFC").toLowerCase();
}

/** Âm tiết: chuỗi chữ cái/số Unicode liên tiếp; mọi ký tự khác là ranh giới. */
export function syllables(text: string): string[] {
  return normalizeText(text).match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** Unigram và bigram âm tiết (bigram nối bằng "_"). */
export function tokenize(text: string): string[] {
  const unigrams = syllables(text);
  const bigrams: string[] = [];
  for (let i = 0; i + 1 < unigrams.length; i += 1)
    bigrams.push(`${unigrams[i]}_${unigrams[i + 1]}`);
  return [...unigrams, ...bigrams];
}

export type SparseVector = Map<string, number>;

/**
 * Vector TF-IDF đã chuẩn hóa L2 cho từng tài liệu.
 * tf = 1 + ln(count) (dập tắt từ lặp); idf = ln((1 + N) / (1 + df)) + 1 (idf mượt, không âm).
 */
export function buildTfIdf(documents: string[]): SparseVector[] {
  const counts = documents.map((doc) => {
    const tf = new Map<string, number>();
    for (const token of tokenize(doc)) tf.set(token, (tf.get(token) ?? 0) + 1);
    return tf;
  });
  const df = new Map<string, number>();
  for (const tf of counts) for (const token of tf.keys()) df.set(token, (df.get(token) ?? 0) + 1);
  const n = documents.length;
  return counts.map((tf) => {
    const vector: SparseVector = new Map();
    let norm = 0;
    for (const [token, count] of tf) {
      const weight = (1 + Math.log(count)) * (Math.log((1 + n) / (1 + (df.get(token) ?? 0))) + 1);
      vector.set(token, weight);
      norm += weight * weight;
    }
    norm = Math.sqrt(norm);
    if (norm > 0) for (const [token, weight] of vector) vector.set(token, weight / norm);
    return vector;
  });
}

/** Cosine của hai vector thưa đã chuẩn hóa L2 (= tích vô hướng). */
export function cosineSparse(a: SparseVector, b: SparseVector): number {
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let dot = 0;
  for (const [token, weight] of small) dot += weight * (large.get(token) ?? 0);
  return dot;
}

/** Cosine của hai vector đặc; 0 khi một vector bằng 0 hoặc khác số chiều. */
export function cosineDense(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}
