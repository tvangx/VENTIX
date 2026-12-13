import { Injectable } from "@nestjs/common";
import { uuidv7 } from "uuidv7";
import { TicketRepository } from "../tickets/ticket.repository";

export type TxKind = "MINT" | "TRANSFER" | "REVOKE";
export type TxStatus = "SUBMITTED" | "CONFIRMED" | "REVERTED" | "REPLACED";

export interface SignedTx {
  ticketId: string;
  kind: TxKind;
  chainId: number;
  wallet: string;
  nonce: number;
  txHash: string;
  rawTx: string;
}

export interface TxRow {
  id: string;
  ticket_id: string;
  kind: TxKind;
  nonce: number;
  tx_hash: string;
  raw_tx: string;
  submitted_at: Date;
}

const INSERT = `INSERT INTO nft_chain_txs (id,ticket_id,kind,chain_id,wallet_address,nonce,tx_hash,raw_tx)
  VALUES ($1::uuid,$2::uuid,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING RETURNING id`;

const values = (tx: SignedTx) => [
  uuidv7(),
  tx.ticketId,
  tx.kind,
  tx.chainId,
  tx.wallet,
  tx.nonce,
  tx.txHash,
  tx.rawTx,
];

/** Sổ giao dịch đã ký. Giao dịch đã ký là dữ liệu công khai sau khi phát, không chứa khóa. */
@Injectable()
export class NftTxRepository {
  constructor(private readonly tickets: TicketRepository) {}

  async inflight(chainId: number, wallet: string): Promise<TxRow | null> {
    const result = await this.tickets.pool.query<TxRow>(
      "SELECT * FROM nft_chain_txs WHERE chain_id=$1 AND wallet_address=$2 AND status='SUBMITTED'",
      [chainId, wallet],
    );
    return result.rows[0] ?? null;
  }

  /** Mọi bản đã ký của cùng nonce (kể cả bản bị thay phí): bất kỳ bản nào cũng có thể được đào. */
  async sameNonce(chainId: number, wallet: string, nonce: number): Promise<TxRow[]> {
    const result = await this.tickets.pool.query<TxRow>(
      "SELECT * FROM nft_chain_txs WHERE chain_id=$1 AND wallet_address=$2 AND nonce=$3 ORDER BY created_at DESC",
      [chainId, wallet, nonce],
    );
    return result.rows;
  }

  /** false khi ví đã có giao dịch đang bay (replica khác vừa ghi). */
  async insert(tx: SignedTx): Promise<boolean> {
    const result = await this.tickets.pool.query(INSERT, values(tx));
    return result.rowCount === 1;
  }

  async replace(previousId: string, tx: SignedTx): Promise<boolean> {
    return this.tickets.db.transaction(async (executor) => {
      const retired = await executor.query(
        "UPDATE nft_chain_txs SET status='REPLACED',updated_at=now() WHERE id=$1::uuid AND status='SUBMITTED' RETURNING id",
        [previousId],
      );
      if (!retired.length) return false;
      const inserted = await executor.query(INSERT, values(tx));
      return inserted.length === 1;
    });
  }

  /** Đóng giao dịch đang bay; `minedId` là bản đã thực sự nằm trong block (có thể là bản cũ). */
  async settle(
    inflightId: string,
    minedId: string | null,
    status: TxStatus,
    blockNumber: number | null,
  ): Promise<void> {
    await this.tickets.db.transaction(async (executor) => {
      const retired = await executor.query(
        "UPDATE nft_chain_txs SET status='REPLACED',updated_at=now() WHERE id=$1::uuid AND status='SUBMITTED' RETURNING id",
        [inflightId],
      );
      if (!retired.length || !minedId) return;
      await executor.query(
        "UPDATE nft_chain_txs SET status=$2,block_number=$3,updated_at=now() WHERE id=$1::uuid RETURNING id",
        [minedId, status, blockNumber],
      );
    });
  }

  async confirmedMintHash(ticketId: string): Promise<string | null> {
    const result = await this.tickets.pool.query<{ tx_hash: string }>(
      "SELECT tx_hash FROM nft_chain_txs WHERE ticket_id=$1::uuid AND kind='MINT' AND status='CONFIRMED'",
      [ticketId],
    );
    return result.rows[0]?.tx_hash ?? null;
  }
}
