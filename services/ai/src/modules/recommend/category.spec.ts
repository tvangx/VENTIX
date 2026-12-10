import { CategoryDef, inferCategories, inferCategoryByKeywords } from "./category";

const CATEGORIES: CategoryDef[] = [
  { slug: "pop", name: "Pop", wikidata_ids: [], keywords: ["nhạc pop", "pop"] },
  { slug: "rock", name: "Rock", wikidata_ids: [], keywords: ["rock", "pop rock"] },
  { slug: "rnb-hiphop", name: "R&B", wikidata_ids: [], keywords: ["rhythm and blues"] },
  { slug: "co-dien-jazz", name: "Jazz", wikidata_ids: [], keywords: ["jazz", "blues"] },
];

describe("category inference", () => {
  it("uses longest non-overlapping keyword matches", () => {
    expect(inferCategoryByKeywords("Thể loại: pop rock.", CATEGORIES)).toBe("rock");
    expect(inferCategoryByKeywords("Thể loại: rhythm and blues.", CATEGORIES)).toBe("rnb-hiphop");
  });

  it("breaks ties by the genre mentioned first", () => {
    const text = "Đêm nhạc. Thể loại: nhạc pop, rhythm and blues.";
    expect(inferCategoryByKeywords(text, CATEGORIES)).toBe("pop");
  });

  it("falls back to the nearest embedding centroid, else null", () => {
    const result = inferCategories(
      [
        { id: "a", text: "nhạc pop", embedding: [1, 0] },
        { id: "b", text: "jazz", embedding: [0, 1] },
        { id: "c", text: "không có từ khóa", embedding: [0.9, 0.1] },
        { id: "d", text: "không có từ khóa", embedding: null },
      ],
      CATEGORIES,
    );
    expect(result.get("c")).toBe("pop");
    expect(result.get("d")).toBeNull();
  });
});
