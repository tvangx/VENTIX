import { Injectable } from "@nestjs/common";
import { SqlExecutor } from "@ticketing/outbox-inbox";
import { TicketRepository } from "../tickets/ticket.repository";
import { MintResult } from "./minter";

export interface MintJob {
  id: string;
  ticket_id: string;
  event_id: string;
  owner_user_id: string;
  source_message_id: string;
  trace_id: string;
  attempts: number;
  version: number;
}

export interface SyncJob {
  ticket_id: string;
  trace_id: string;
  owner_user_id: string;
  revoked: boolean;
  revision: number;
  attempts: number;
  version: number;
}

@Injectable()
export class NftRepository {
  constructor(private readonly tickets: TicketRepository) {}

  async claim(options: { maxAttempts: number; leaseMs: number }): Promise<MintJob | null> {
    return this.tickets.db.transaction(async (executor) => {
      // Hết budget sau crash cũng phải đạt trạng thái cuối, không kẹt MINTING mãi.
      await executor.query(
        `WITH exhausted AS (
          SELECT id FROM nft_mints WHERE attempts >= $1
          AND (status='PENDING' OR (status='MINTING' AND lease_until <= now()))
          ORDER BY next_attempt_at,id FOR UPDATE SKIP LOCKED LIMIT 100
        ) UPDATE nft_mints n SET status='FAILED',lease_until=NULL,last_error='LEASE_EXPIRED',
          version=n.version+1,updated_at=now() FROM exhausted e WHERE n.id=e.id RETURNING n.id`,
        [options.maxAttempts],
      );
      const jobs = await executor.query<MintJob>(
        `WITH candidate AS (
          SELECT id FROM nft_mints WHERE attempts < $1
          AND ((status='PENDING' AND next_attempt_at <= now()) OR (status='MINTING' AND lease_until <= now()))
          ORDER BY next_attempt_at,id FOR UPDATE SKIP LOCKED LIMIT 1
        ) UPDATE nft_mints n SET status='MINTING',attempts=n.attempts+1,version=n.version+1,
          lease_until=now()+($2 * interval '1 millisecond'),updated_at=now()
          FROM candidate c WHERE n.id=c.id
          RETURNING n.*,(SELECT t.owner_user_id FROM tickets t WHERE t.id=n.ticket_id) AS owner_user_id`,
        [options.maxAttempts, options.leaseMs],
      );
      return jobs[0] ?? null;
    });
  }

  async complete(job: MintJob, result: MintResult): Promise<boolean> {
    const updated = await this.tickets.pool.query(
      `UPDATE nft_mints SET status='MINTED',provider=$3,token_id=$4,tx_hash=$5,
       metadata_uri=$6,mock_reference=$7,chain_id=$8,contract_address=$9,holder_address=$10,lease_until=NULL,last_error=NULL,version=version+1,updated_at=now()
       WHERE id=$1::uuid AND version=$2 AND status='MINTING' AND lease_until>now() RETURNING id`,
      [
        job.id,
        job.version,
        result.provider,
        result.tokenId,
        result.txHash,
        result.metadataUri,
        result.mockReference,
        result.chain?.chainId ?? null,
        result.chain?.contractAddress ?? null,
        result.chain?.holderAddress ?? null,
      ],
    );
    return updated.rowCount === 1;
  }

  async fail(job: MintJob, maxAttempts: number, delayMs: number): Promise<boolean> {
    const updated = await this.tickets.pool.query(
      `UPDATE nft_mints SET status=CASE WHEN attempts >= $3 THEN 'FAILED' ELSE 'PENDING' END,
       next_attempt_at=now()+($4 * interval '1 millisecond'),lease_until=NULL,last_error='MINT_FAILED',
       version=version+1,updated_at=now()
       WHERE id=$1::uuid AND version=$2 AND status='MINTING' AND lease_until>now() RETURNING id`,
      [job.id, job.version, maxAttempts, delayMs],
    );
    return updated.rowCount === 1;
  }

  async defer(job: MintJob, code: string, delayMs: number): Promise<boolean> {
    const updated = await this.tickets.pool.query(
      `UPDATE nft_mints SET status='PENDING',attempts=attempts-1,next_attempt_at=now()+($3 * interval '1 millisecond'),
       lease_until=NULL,last_error=$4,version=version+1,updated_at=now()
       WHERE id=$1::uuid AND version=$2 AND status='MINTING' AND lease_until>now() RETURNING id`,
      [job.id, job.version, delayMs, code],
    );
    return updated.rowCount === 1;
  }

  /** Vé đổi chủ hoặc bị thu hồi: đánh dấu cần đối chiếu lại; thay đổi mới được cấp lại ngân sách thử. */
  async requestSync(executor: SqlExecutor, ticketId: string, traceId: string): Promise<void> {
    await executor.query(
      `INSERT INTO nft_sync (ticket_id,trace_id) SELECT id,$2 FROM tickets WHERE id=$1::uuid
       ON CONFLICT (ticket_id) DO UPDATE SET revision=nft_sync.revision+1,attempts=0,
       next_attempt_at=now(),trace_id=EXCLUDED.trace_id,updated_at=now() RETURNING ticket_id`,
      [ticketId, traceId],
    );
  }

  async claimSync(options: {
    provider: string;
    maxAttempts: number;
    leaseMs: number;
  }): Promise<SyncJob | null> {
    return this.tickets.db.transaction(async (executor) => {
      const jobs = await executor.query<SyncJob>(
        `WITH candidate AS (
          SELECT s.ticket_id FROM nft_sync s JOIN nft_mints m ON m.ticket_id=s.ticket_id
          WHERE s.revision > s.synced_revision AND m.status='MINTED' AND m.provider=$1
          AND s.attempts < $2 AND s.next_attempt_at <= now() AND (s.lease_until IS NULL OR s.lease_until <= now())
          ORDER BY s.next_attempt_at,s.ticket_id FOR UPDATE OF s SKIP LOCKED LIMIT 1
        ) UPDATE nft_sync s SET attempts=s.attempts+1,version=s.version+1,
          lease_until=now()+($3 * interval '1 millisecond'),updated_at=now()
          FROM candidate c, tickets t WHERE s.ticket_id=c.ticket_id AND t.id=s.ticket_id
          RETURNING s.ticket_id,s.trace_id,s.revision,s.attempts,s.version,t.owner_user_id,
          t.status IN ('REVOKED','REFUNDED') AS revoked`,
        [options.provider, options.maxAttempts, options.leaseMs],
      );
      return jobs[0] ?? null;
    });
  }

  /** Chỉ đánh dấu đến revision đã đọc: thay đổi đến trong lúc gửi vẫn còn chờ đồng bộ. */
  async completeSync(job: SyncJob): Promise<boolean> {
    const updated = await this.tickets.pool.query(
      `UPDATE nft_sync SET synced_revision=$3,attempts=0,lease_until=NULL,last_error=NULL,version=version+1,updated_at=now()
       WHERE ticket_id=$1::uuid AND version=$2 AND lease_until>now() RETURNING ticket_id`,
      [job.ticket_id, job.version, job.revision],
    );
    return updated.rowCount === 1;
  }

  /** consume=false khi đang chờ hoặc hạ tầng lỗi: trả lại lượt thử. */
  async releaseSync(
    job: SyncJob,
    code: string,
    delayMs: number,
    consume: boolean,
  ): Promise<boolean> {
    const updated = await this.tickets.pool.query(
      `UPDATE nft_sync SET attempts=GREATEST(attempts-$5::int,0),next_attempt_at=now()+($3 * interval '1 millisecond'),
       lease_until=NULL,last_error=$4,version=version+1,updated_at=now()
       WHERE ticket_id=$1::uuid AND version=$2 AND lease_until>now() RETURNING ticket_id`,
      [job.ticket_id, job.version, delayMs, code, consume ? 0 : 1],
    );
    return updated.rowCount === 1;
  }
}
