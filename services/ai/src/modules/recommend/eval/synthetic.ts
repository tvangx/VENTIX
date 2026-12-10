import { inferCategoryByKeywords, type CategoryDef } from "../category";
import { slugsForGenres, type LabeledItem } from "./category-eval";
import { mulberry32, weightedIndex } from "./rng";
import type { EvalDataset, EvalInteraction } from "./types";

/** Seed của bộ sinh tương tác AI-04 (khác seed persona 20261210 và seed catalog 20261211). */
export const SYNTHETIC_SEED = 20261212;
/** Tỷ lệ lượt chọn theo thể loại ưa thích; phần còn lại theo độ phổ biến toàn cục (nhiễu). */
export const PREFERENCE_SHARE = 0.7;
export const MIN_INTERACTIONS = 5;
export const MAX_INTERACTIONS = 15;

export interface ArtistRecord {
  qid: string;
  name: string;
  sitelinks: number;
  genres: Array<{ qid: string; label: string }>;
}

export interface PersonaRecord {
  persona_id: string;
  arts_persona: string;
  hobbies_and_interests_list: string;
}

export interface SyntheticData {
  dataset: EvalDataset;
  /** Item kèm nhãn Wikidata, dùng cho đánh giá thể loại. */
  labeledItems: LabeledItem[];
  /** Số persona có sở thích suy ra từ văn bản (phần còn lại được gán ngẫu nhiên theo seed). */
  personasWithTextPreference: number;
}

/** Văn bản item giống mô tả do `scripts/seed-catalog.mjs` tạo (bỏ venue và dòng đánh dấu tổng hợp). */
export function artistEventText(artist: ArtistRecord): string {
  const genres = artist.genres.map((genre) => genre.label).join(", ");
  return `${artist.name} – Live. Đêm nhạc của ${artist.name}. Thể loại: ${genres}.`;
}

/**
 * Sinh catalog (1 sự kiện/nghệ sĩ Wikidata) và tương tác của persona Nemotron. Dữ liệu là
 * **tổng hợp**: sở thích suy từ mô tả nghệ thuật/sở thích của persona bằng chính luật từ khóa thể
 * loại, nên có xu hướng tự khớp với mô hình nội dung (xem mục Giới hạn của báo cáo).
 */
export function generateSynthetic(
  artists: ArtistRecord[],
  personas: PersonaRecord[],
  categories: CategoryDef[],
  seed = SYNTHETIC_SEED,
): SyntheticData {
  const random = mulberry32(seed);
  const labeledItems: LabeledItem[] = artists.map((artist) => ({
    id: `evt-${artist.qid}`,
    text: artistEventText(artist),
    labels: slugsForGenres(
      artist.genres.map((genre) => genre.qid),
      categories,
    ),
  }));
  const popularityWeight = artists.map((artist) => Math.max(1, artist.sitelinks));
  const byCategory = new Map<string, number[]>();
  labeledItems.forEach((item, i) => {
    const primary = item.labels[0];
    if (!primary) return;
    byCategory.set(primary, [...(byCategory.get(primary) ?? []), i]);
  });
  const slugs = [...byCategory.keys()].sort();

  const interactions: EvalInteraction[] = [];
  let withTextPreference = 0;
  const base = Date.UTC(2026, 10, 1);
  personas.forEach((persona, p) => {
    const text = `${persona.arts_persona} ${persona.hobbies_and_interests_list}`;
    const inferred = inferCategoryByKeywords(text, categories);
    const preferences: string[] = [];
    if (inferred && byCategory.has(inferred)) {
      preferences.push(inferred);
      withTextPreference += 1;
    } else {
      preferences.push(slugs[Math.floor(random() * slugs.length)] as string);
    }
    if (random() < 0.5) {
      const extra = slugs[Math.floor(random() * slugs.length)] as string;
      if (!preferences.includes(extra)) preferences.push(extra);
    }
    const count =
      MIN_INTERACTIONS + Math.floor(random() * (MAX_INTERACTIONS - MIN_INTERACTIONS + 1));
    const seen = new Set<number>();
    for (let step = 0; step < count; step += 1) {
      let chosen = -1;
      for (let attempt = 0; attempt < 20 && (chosen < 0 || seen.has(chosen)); attempt += 1) {
        if (random() < PREFERENCE_SHARE) {
          const slug = preferences[Math.floor(random() * preferences.length)] as string;
          const pool = byCategory.get(slug) ?? [];
          chosen = pool[
            weightedIndex(
              pool.map((i) => popularityWeight[i] ?? 1),
              random,
            )
          ] as number;
        } else {
          chosen = weightedIndex(popularityWeight, random);
        }
      }
      if (chosen < 0 || seen.has(chosen)) continue;
      seen.add(chosen);
      interactions.push({
        userId: persona.persona_id,
        itemId: (labeledItems[chosen] as LabeledItem).id,
        ts: base + p * 1_000 + step * 3_600_000,
      });
    }
  });

  return {
    dataset: {
      name: "synthetic-personas",
      synthetic: true,
      seed,
      items: labeledItems.map(({ id, text }) => ({ id, text })),
      interactions,
    },
    labeledItems,
    personasWithTextPreference: withTextPreference,
  };
}
