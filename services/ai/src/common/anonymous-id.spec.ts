import { anonymousIdSchema } from "./anonymous-id";

describe("anonymousIdSchema", () => {
  it.each(["3f2b9c1e-8a7d-4e6f-9b0a-1c2d3e4f5a6b", "V1StGXR8_Z5jdHi6B-myT", "abcdefgh"])(
    "accepts %p",
    (id) => {
      expect(anonymousIdSchema.safeParse(id).success).toBe(true);
    },
  );

  it.each(["", "short", "a@example.com", "0912 345 678", "x".repeat(65), "tên-khách-hàng"])(
    "rejects %p",
    (id) => {
      expect(anonymousIdSchema.safeParse(id).success).toBe(false);
    },
  );
});
