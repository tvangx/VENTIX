import type { CategoryDef } from "../category";
import { generateSynthetic, type ArtistRecord, type PersonaRecord } from "./synthetic";

const categories: CategoryDef[] = [
  { slug: "pop", name: "Pop", wikidata_ids: ["Q37073"], keywords: ["pop"] },
  { slug: "dan-gian", name: "Dân gian", wikidata_ids: ["Q235858"], keywords: ["cải lương"] },
];
const artists: ArtistRecord[] = Array.from({ length: 12 }, (_, i) => ({
  qid: `Q${i}`,
  name: `Nghệ sĩ ${i}`,
  sitelinks: i + 1,
  genres: [i % 2 ? { qid: "Q37073", label: "nhạc pop" } : { qid: "Q235858", label: "cải lương" }],
}));
const personas: PersonaRecord[] = Array.from({ length: 20 }, (_, i) => ({
  persona_id: `p${i}`,
  arts_persona: i % 2 ? "Thích nghe nhạc pop" : "Hay xem cải lương",
  hobbies_and_interests_list: "[]",
}));

describe("generateSynthetic", () => {
  it("is deterministic for a fixed seed and labels the dataset as synthetic", () => {
    const a = generateSynthetic(artists, personas, categories, 7);
    const b = generateSynthetic(artists, personas, categories, 7);
    expect(a.dataset.interactions).toEqual(b.dataset.interactions);
    expect(a.dataset).toMatchObject({ synthetic: true, seed: 7 });
    expect(a.dataset.interactions.length).toBeGreaterThanOrEqual(20 * 5);
    expect(a.labeledItems.find((x) => x.id === "evt-Q1")?.labels).toEqual(["pop"]);
    expect(generateSynthetic(artists, personas, categories, 8).dataset.interactions).not.toEqual(
      a.dataset.interactions,
    );
  });
});
