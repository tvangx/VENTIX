import { DeferError } from "./minter";
import { PinataStore } from "./pinata";

describe("ADR-0037 Pinata upload", () => {
  const signal = new AbortController().signal;
  const reply = (status: number, body: unknown = {}) =>
    new Response(JSON.stringify(body), { status });

  it("uploads public metadata once per identical document", async () => {
    const request = jest.fn(async () => reply(200, { data: { cid: "bafy123" } }));
    const store = new PinataStore("jwt", 10, request);
    expect(await store.put("a.json", { a: 1 }, signal)).toBe("ipfs://bafy123");
    expect(await store.put("a.json", { a: 1 }, signal)).toBe("ipfs://bafy123");
    expect(request).toHaveBeenCalledTimes(1);
    const [url, init] = request.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://uploads.pinata.cloud/v3/files");
    expect(init.headers).toEqual({ Authorization: "Bearer jwt" });
    expect((init.body as FormData).get("network")).toBe("public");
  });

  it("defers on rate limit or outage and fails on rejection or a bad reply", async () => {
    for (const status of [429, 503])
      await expect(
        new PinataStore("jwt", 10, async () => reply(status)).put("a", {}, signal),
      ).rejects.toBeInstanceOf(DeferError);
    await expect(
      new PinataStore("jwt", 10, async () => reply(401)).put("a", {}, signal),
    ).rejects.toThrow("IPFS_REJECTED");
    await expect(
      new PinataStore("jwt", 10, async () => reply(200, { data: {} })).put("a", {}, signal),
    ).rejects.toThrow("IPFS_REJECTED");
  });
});
