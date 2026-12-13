import { DeferError, IChainSync, IMinter, mintRequest, retryDelayMs } from "./minter";
import { MintJob, NftRepository, SyncJob } from "./nft.repository";

export interface RunnerOptions {
  maxAttempts: number;
  leaseMs: number;
  timeoutMs: number;
  retryBaseMs: number;
  retryMaxMs: number;
}
export type MintOutcome = "IDLE" | "MINTED" | "RETRY" | "FAILED" | "STALE" | "DEFERRED";
export type SyncOutcome = "IDLE" | "SYNCED" | "RETRY" | "FAILED" | "STALE" | "DEFERRED";

/** Chạy một thao tác với hạn thời gian; adapter nhận signal để dừng sớm. */
async function withTimeout<T>(ms: number, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error("MINT_TIMEOUT"));
      }, ms);
    });
    return await Promise.race([work(controller.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export class NftRunner {
  constructor(
    private readonly repo: NftRepository,
    private readonly minter: IMinter,
    private readonly options: RunnerOptions,
    private readonly observe: (job: MintJob, outcome: MintOutcome) => void = () => undefined,
  ) {}

  async runOnce(): Promise<MintOutcome> {
    const job = await this.repo.claim(this.options);
    if (!job) return "IDLE";
    let outcome: MintOutcome;
    try {
      const request = mintRequest(job.ticket_id, job.event_id, job.owner_user_id);
      const result = await withTimeout(this.options.timeoutMs, (signal) =>
        this.minter.mint(request, signal),
      );
      outcome = (await this.repo.complete(job, result)) ? "MINTED" : "STALE";
    } catch (error) {
      if (error instanceof DeferError) {
        outcome = (await this.repo.defer(job, error.code, error.delayMs)) ? "DEFERRED" : "STALE";
      } else {
        const delay = retryDelayMs(job.attempts, this.options.retryBaseMs, this.options.retryMaxMs);
        const updated = await this.repo.fail(job, this.options.maxAttempts, delay);
        outcome = !updated
          ? "STALE"
          : job.attempts >= this.options.maxAttempts
            ? "FAILED"
            : "RETRY";
      }
    }
    this.observe(job, outcome);
    return outcome;
  }
}

/** Đưa chứng nhận của vé đã mint về đúng chủ sở hữu và trạng thái thu hồi trong DB (ADR-0037). */
export class NftSyncRunner {
  constructor(
    private readonly repo: NftRepository,
    private readonly chain: IChainSync,
    private readonly options: RunnerOptions & { provider: string },
    private readonly observe: (job: SyncJob, outcome: SyncOutcome) => void = () => undefined,
  ) {}

  async runOnce(): Promise<SyncOutcome> {
    const job = await this.repo.claimSync(this.options);
    if (!job) return "IDLE";
    let outcome: SyncOutcome;
    try {
      const request = {
        ticketId: job.ticket_id,
        ownerUserId: job.owner_user_id,
        revoked: job.revoked,
      };
      await withTimeout(this.options.timeoutMs, (signal) => this.chain.sync(request, signal));
      outcome = (await this.repo.completeSync(job)) ? "SYNCED" : "STALE";
    } catch (error) {
      const deferred = error instanceof DeferError;
      const delay = deferred
        ? error.delayMs
        : retryDelayMs(job.attempts, this.options.retryBaseMs, this.options.retryMaxMs);
      const released = await this.repo.releaseSync(
        job,
        deferred ? error.code : "SYNC_FAILED",
        delay,
        !deferred,
      );
      outcome = !released
        ? "STALE"
        : deferred
          ? "DEFERRED"
          : job.attempts >= this.options.maxAttempts
            ? "FAILED"
            : "RETRY";
    }
    this.observe(job, outcome);
    return outcome;
  }
}
