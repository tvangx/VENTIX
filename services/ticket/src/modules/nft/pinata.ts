import { DeferError } from "./minter";

export interface IMetadataStore {
  put(name: string, document: object, signal: AbortSignal): Promise<string>;
}

/** https://docs.pinata.cloud/files/uploading-files: multipart, Bearer JWT, IPFS công khai. */
export class PinataStore implements IMetadataStore {
  private readonly cache = new Map<string, string>();

  constructor(
    private readonly jwt: string,
    private readonly retryDelayMs: number,
    private readonly request: typeof fetch = fetch,
  ) {}

  async put(name: string, document: object, signal: AbortSignal): Promise<string> {
    const body = JSON.stringify(document);
    const cached = this.cache.get(body);
    if (cached) return cached;
    const form = new FormData();
    form.append("network", "public");
    form.append("name", name);
    form.append("file", new Blob([body], { type: "application/json" }), name);
    const response = await this.request("https://uploads.pinata.cloud/v3/files", {
      method: "POST",
      headers: { Authorization: `Bearer ${this.jwt}` },
      body: form,
      signal,
    });
    if (!response.ok) {
      // 4xx (sai JWT, sai yêu cầu) tiêu ngân sách thử; 429/5xx là tạm thời.
      if (response.status === 429 || response.status >= 500)
        throw new DeferError("IPFS_UNAVAILABLE", this.retryDelayMs);
      throw new Error("IPFS_REJECTED");
    }
    const payload = (await response.json()) as { data?: { cid?: unknown } };
    const cid = payload.data?.cid;
    if (typeof cid !== "string" || !/^[A-Za-z0-9]+$/.test(cid)) throw new Error("IPFS_REJECTED");
    const uri = `ipfs://${cid}`;
    this.cache.set(body, uri);
    return uri;
  }
}
