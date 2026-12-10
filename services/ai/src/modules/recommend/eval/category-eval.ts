import { inferCategories, type CategoryDef } from "../category";

const ROW =
  /\(\s*'[^']*',\s*'([^']+)',\s*'([^']+)',\s*ARRAY\[([^\]]*)\],\s*ARRAY\[([^\]]*)\]\s*\)/g;
const quoted = (list: string): string[] => [...list.matchAll(/'([^']*)'/g)].map((m) => m[1] ?? "");

/**
 * Đọc danh mục thể loại từ migration seed (`ai_categories_seed`), là nguồn sự thật duy nhất của
 * production, để đánh giá offline dùng đúng từ khóa và QID như service.
 */
export function parseCategorySeed(sql: string): CategoryDef[] {
  const categories = [...sql.matchAll(ROW)].map((m) => ({
    slug: m[1] ?? "",
    name: m[2] ?? "",
    wikidata_ids: quoted(m[3] ?? ""),
    keywords: quoted(m[4] ?? ""),
  }));
  if (categories.length === 0) throw new Error("no categories found in seed migration");
  return categories;
}

/** Slug của các thể loại Wikidata (theo thứ tự P136 của nghệ sĩ), bỏ trùng. */
export function slugsForGenres(genreQids: string[], categories: CategoryDef[]): string[] {
  const out: string[] = [];
  for (const qid of genreQids) {
    const category = categories.find((c) => c.wikidata_ids.includes(qid));
    if (category && !out.includes(category.slug)) out.push(category.slug);
  }
  return out;
}

export interface LabeledItem {
  id: string;
  text: string;
  /** Slug ánh xạ từ P136; phần tử đầu là nhãn chính. */
  labels: string[];
}

export interface CategoryEvalResult {
  variant: string;
  items: number;
  /** Tỷ lệ item được gán thể loại (khác null). */
  assigned: number;
  /** Dự đoán = nhãn chính. */
  accuracy: number;
  /** Dự đoán nằm trong tập nhãn của nghệ sĩ (nghệ sĩ nhiều thể loại). */
  accuracyAny: number;
  /** Macro-F1 theo nhãn chính, trung bình trên các thể loại có trong nhãn thật hoặc dự đoán. */
  macroF1: number;
  /** Baseline: luôn đoán thể loại chính phổ biến nhất. */
  majorityAccuracy: number;
  majoritySlug: string;
}

/**
 * Accuracy và macro-F1 của bộ suy luận production (`inferCategories`, luật từ khóa; offline không có
 * embedding nên không có bước tâm cụm) so với nhãn Wikidata. Chỉ tính item có ít nhất một nhãn.
 */
export function evaluateCategories(
  variant: string,
  items: LabeledItem[],
  categories: CategoryDef[],
): CategoryEvalResult {
  const labeled = items.filter((item) => item.labels.length > 0);
  const predicted = inferCategories(
    labeled.map((item) => ({ id: item.id, text: item.text, embedding: null })),
    categories,
  );
  let correct = 0;
  let correctAny = 0;
  let assigned = 0;
  const tp = new Map<string, number>();
  const fp = new Map<string, number>();
  const fn = new Map<string, number>();
  const bump = (map: Map<string, number>, key: string): void => {
    map.set(key, (map.get(key) ?? 0) + 1);
  };
  const primaryCounts = new Map<string, number>();
  for (const item of labeled) {
    const truth = item.labels[0] as string;
    bump(primaryCounts, truth);
    const guess = predicted.get(item.id) ?? null;
    if (guess !== null) assigned += 1;
    if (guess !== null && item.labels.includes(guess)) correctAny += 1;
    if (guess === truth) {
      correct += 1;
      bump(tp, truth);
    } else {
      bump(fn, truth);
      if (guess !== null) bump(fp, guess);
    }
  }
  const classes = new Set([...tp.keys(), ...fp.keys(), ...fn.keys()]);
  let f1Sum = 0;
  for (const slug of classes) {
    const t = tp.get(slug) ?? 0;
    const precision = t + (fp.get(slug) ?? 0) ? t / (t + (fp.get(slug) ?? 0)) : 0;
    const recall = t + (fn.get(slug) ?? 0) ? t / (t + (fn.get(slug) ?? 0)) : 0;
    f1Sum += precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
  }
  const [majoritySlug, majorityCount] = [...primaryCounts].sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  )[0] ?? ["", 0];
  const n = labeled.length;
  return {
    variant,
    items: n,
    assigned: n ? assigned / n : 0,
    accuracy: n ? correct / n : 0,
    accuracyAny: n ? correctAny / n : 0,
    macroF1: classes.size ? f1Sum / classes.size : 0,
    majorityAccuracy: n ? majorityCount / n : 0,
    majoritySlug,
  };
}
