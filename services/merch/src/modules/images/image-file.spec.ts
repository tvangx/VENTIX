import {
  matchesMagicBytes,
  newPublicImageKeys,
  publicAssetUrl,
  stagingKey,
  thumbnailKeyFor,
} from "./image-file";

const PRODUCT = "41000000-0000-4000-8000-00000000000A";

describe("image-file", () => {
  it("derives the thumbnail key only for generated keys", () => {
    const keys = newPublicImageKeys(PRODUCT);
    expect(thumbnailKeyFor(keys.image)).toBe(keys.thumbnail);
    expect(thumbnailKeyFor("public/products/x.webp")).toBeNull();
    expect(thumbnailKeyFor(null)).toBeNull();
  });

  it("exposes only public/ keys", () => {
    expect(publicAssetUrl("http://cdn/b/", "public/a b.webp")).toBe(
      "http://cdn/b/public/a%20b.webp",
    );
    expect(publicAssetUrl("http://cdn/b", stagingKey(PRODUCT, PRODUCT))).toBeNull();
    expect(publicAssetUrl(undefined, "public/a.webp")).toBeNull();
  });

  it("checks magic bytes against the declared type", () => {
    const jpeg = Buffer.from([255, 216, 255, 224]);
    expect(matchesMagicBytes("image/jpeg", jpeg)).toBe(true);
    expect(matchesMagicBytes("image/png", jpeg)).toBe(false);
    expect(matchesMagicBytes("image/webp", Buffer.from("RIFF1234WEBP"))).toBe(true);
    expect(matchesMagicBytes("image/webp", Buffer.alloc(0))).toBe(false);
  });
});
