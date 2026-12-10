import { cosineDense, syllables } from "./text";

/** Một dòng `categories` (seed ở migration `ai_categories_seed`, nguồn sự thật duy nhất). */
export interface CategoryDef {
  slug: string;
  name: string;
  wikidata_ids: string[];
  keywords: string[];
}

interface KeywordMatch {
  slug: string;
  start: number;
  length: number;
}

function findMatches(tokens: string[], categories: CategoryDef[]): KeywordMatch[] {
  const matches: KeywordMatch[] = [];
  for (const category of categories) {
    for (const keyword of category.keywords) {
      const kw = syllables(keyword);
      if (kw.length === 0) continue;
      for (let start = 0; start + kw.length <= tokens.length; start += 1) {
        if (kw.every((token, offset) => tokens[start + offset] === token)) {
          matches.push({ slug: category.slug, start, length: kw.length });
        }
      }
    }
  }
  return matches;
}

/**
 * Luật từ khóa. Khớp dài nhất trước và không chồng lấn, để "pop rock" không bị đếm thêm là "pop",
 * "rhythm and blues" không bị đếm thêm là "blues". Thể loại có nhiều lượt khớp nhất thắng; hòa thì
 * thể loại xuất hiện sớm nhất trong văn bản thắng (mô tả liệt kê thể loại chính trước).
 */
export function inferCategoryByKeywords(text: string, categories: CategoryDef[]): string | null {
  const tokens = syllables(text);
  const matches = findMatches(tokens, categories).sort(
    (a, b) => b.length - a.length || a.start - b.start,
  );
  const covered = new Array<boolean>(tokens.length).fill(false);
  const tally = new Map<string, { count: number; first: number }>();
  for (const match of matches) {
    const span = covered.slice(match.start, match.start + match.length);
    if (span.some(Boolean)) continue;
    covered.fill(true, match.start, match.start + match.length);
    const entry = tally.get(match.slug) ?? { count: 0, first: match.start };
    entry.count += 1;
    entry.first = Math.min(entry.first, match.start);
    tally.set(match.slug, entry);
  }
  let best: { slug: string; count: number; first: number } | null = null;
  for (const [slug, entry] of tally) {
    if (
      !best ||
      entry.count > best.count ||
      (entry.count === best.count && entry.first < best.first)
    ) {
      best = { slug, ...entry };
    }
  }
  return best?.slug ?? null;
}

/** Tâm cụm = trung bình embedding của các item đã gán được thể loại bằng luật. */
export function buildCentroids(
  labeled: Array<{ slug: string; embedding: number[] }>,
): Map<string, number[]> {
  const sums = new Map<string, { sum: number[]; n: number }>();
  for (const { slug, embedding } of labeled) {
    const entry = sums.get(slug) ?? { sum: new Array<number>(embedding.length).fill(0), n: 0 };
    if (entry.sum.length !== embedding.length) continue;
    embedding.forEach((value, i) => {
      entry.sum[i] = (entry.sum[i] ?? 0) + value;
    });
    entry.n += 1;
    sums.set(slug, entry);
  }
  return new Map([...sums].map(([slug, { sum, n }]) => [slug, sum.map((v) => v / n)]));
}

/** Tâm cụm gần nhất theo cosine; `null` khi không có tâm cụm nào. */
export function nearestCentroid(
  embedding: number[],
  centroids: Map<string, number[]>,
): string | null {
  let best: { slug: string; sim: number } | null = null;
  for (const [slug, centroid] of centroids) {
    const sim = cosineDense(embedding, centroid);
    if (!best || sim > best.sim) best = { slug, sim };
  }
  return best?.slug ?? null;
}

export interface CategoryInput {
  id: string;
  text: string;
  embedding: number[] | null;
}

/**
 * Suy luận thể loại (F5): luật từ khóa trước; item không khớp từ khóa nào mà có embedding thì lấy
 * tâm cụm gần nhất; không có cả hai thì để `null`.
 */
export function inferCategories(
  items: CategoryInput[],
  categories: CategoryDef[],
): Map<string, string | null> {
  const result = new Map<string, string | null>();
  const labeled: Array<{ slug: string; embedding: number[] }> = [];
  for (const item of items) {
    const slug = inferCategoryByKeywords(item.text, categories);
    result.set(item.id, slug);
    if (slug && item.embedding) labeled.push({ slug, embedding: item.embedding });
  }
  const centroids = buildCentroids(labeled);
  for (const item of items) {
    if (result.get(item.id) === null && item.embedding) {
      result.set(item.id, nearestCentroid(item.embedding, centroids));
    }
  }
  return result;
}
