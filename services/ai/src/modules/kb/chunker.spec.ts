import { chunkMarkdown, documentIdFor } from "./chunker";
import { faqToDocuments, parsePolicyMarkdown } from "./kb-sources";

describe("chunkMarkdown", () => {
  it("splits on ## sections, drops the # title and keeps headings in order", () => {
    const chunks = chunkMarkdown(
      "# Chính sách\n\nMở đầu ngắn.\n\n## Giữ ghế\n\nGiữ 10 phút.\n\n## Hoàn tiền\n\nHoàn toàn bộ.\n",
    );
    expect(chunks).toEqual([
      { ord: 0, heading: null, content: "Mở đầu ngắn." },
      { ord: 1, heading: "Giữ ghế", content: "Giữ 10 phút." },
      { ord: 2, heading: "Hoàn tiền", content: "Hoàn toàn bộ." },
    ]);
  });

  it("splits a long section by paragraph under the limit and keeps the section heading", () => {
    const para = (c: string): string => c.repeat(50);
    const chunks = chunkMarkdown(`## Dài\n\n${para("a")}\n\n${para("b")}\n\n${para("c")}`, 90);
    expect(chunks.map((c) => c.heading)).toEqual(["Dài", "Dài", "Dài"]);
    expect(chunks.every((c) => c.content.length <= 90)).toBe(true);
    expect(chunks.map((c) => c.ord)).toEqual([0, 1, 2]);
  });
});

describe("kb sources", () => {
  it("carries source metadata from front matter and gives stable ids", () => {
    const doc = parsePolicyMarkdown(
      "giu-ghe",
      "---\ntitle: Giữ ghế\nsource: adr-0002\nsource_url: docs/adr/0002.md\n---\n# Giữ ghế\n\n## A\n\nB\n",
    );
    expect(doc).toMatchObject({
      key: "policy:giu-ghe",
      title: "Giữ ghế",
      source: "adr-0002",
      sourceUrl: "docs/adr/0002.md",
    });
    expect(doc.id).toBe(documentIdFor("policy:giu-ghe"));
    expect(doc.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it("turns each FAQ entry into a one-section document headed by the question", () => {
    const [doc] = faqToDocuments([
      { id: "giu-ghe", category: "mua-ve", question: "Giữ bao lâu?", answer: "10 phút." },
    ]);
    expect(doc?.source).toBe("faq");
    expect(chunkMarkdown(doc?.content ?? "")).toEqual([
      { ord: 0, heading: "Giữ bao lâu?", content: "10 phút." },
    ]);
  });
});
