import { buildTfIdf, cosineSparse, tokenize } from "./text";

describe("Vietnamese TF-IDF", () => {
  it("normalizes NFC + lowercase and emits syllable unigrams and bigrams", () => {
    const nfd = "Nhạc Trẻ".normalize("NFD");
    expect(tokenize(nfd)).toEqual(["nhạc", "trẻ", "nhạc_trẻ"]);
  });

  it("ranks a document sharing a compound term above an unrelated one", () => {
    const [query, related, unrelated] = buildTfIdf([
      "Đêm nhạc dân ca quan họ Bắc Ninh",
      "Liveshow dân ca quan họ tại Hà Nội",
      "Giải chạy marathon thành phố",
    ]);
    const relatedScore = cosineSparse(query!, related!);
    expect(relatedScore).toBeGreaterThan(0);
    expect(relatedScore).toBeGreaterThan(cosineSparse(query!, unrelated!));
  });
});
