import { newMessage } from "@ticketing/event-contracts";
import { randomBytes, randomUUID } from "node:crypto";
import { Contract } from "ethers";
import {
  EvmMinter,
  EvmOptions,
  holderAddressOf,
  tokenIdOf,
} from "../../src/modules/nft/evm-minter";
import { NftTxRepository } from "../../src/modules/nft/nft-tx.repository";
import { NftRunner, NftSyncRunner } from "../../src/modules/nft/nft-runner";
import { NftRepository } from "../../src/modules/nft/nft.repository";
import { IMetadataStore } from "../../src/modules/nft/pinata";
import { startChain } from "../support/chain";
import { issuedTicket, nftInbox } from "../support/nft";
import { fixture } from "../support/ticket";

describe("ADR-0037 NFT on a real EVM node", () => {
  let context: Awaited<ReturnType<typeof fixture>>;
  let chain: Awaited<ReturnType<typeof startChain>>;
  let repo: NftRepository;
  let txs: NftTxRepository;
  let inbox: ReturnType<typeof nftInbox>;
  let contract: Contract;
  const minters: EvmMinter[] = [];
  const documents: object[] = [];
  const metadata: IMetadataStore = {
    async put(_name, document) {
      documents.push(document);
      return "ipfs://bafytest";
    },
  };
  const holderSecret = randomBytes(32).toString("hex");
  const runnerOptions = {
    maxAttempts: 3,
    leaseMs: 30000,
    timeoutMs: 20000,
    retryBaseMs: 10,
    retryMaxMs: 20,
    provider: "AMOY",
  };

  beforeAll(async () => {
    context = await fixture();
    chain = await startChain();
    repo = new NftRepository(context.repo);
    txs = new NftTxRepository(context.repo);
    contract = new Contract(chain.contractAddress, chain.abi, chain.provider);
  });
  beforeEach(async () => {
    Object.assign(chain.faults, { down: false, dropSends: 0, finalityLag: 0 });
    await context.repo.pool.query("DELETE FROM nft_sync");
    await context.repo.pool.query("DELETE FROM nft_chain_txs");
    await context.repo.pool.query("DELETE FROM nft_mints");
    inbox = nftInbox(context);
  });
  afterAll(async () => {
    minters.forEach((minter) => minter.destroy());
    await chain?.close();
    await context?.close();
  });

  function workers(overrides: Partial<EvmOptions> = {}) {
    const minter = new EvmMinter(
      {
        rpcUrl: chain.url,
        chainId: 31337,
        contractAddress: chain.contractAddress,
        privateKey: chain.privateKey,
        holderSecret,
        minPriorityFeeGwei: 1,
        maxFeeGwei: 500,
        pendingDelayMs: 10,
        stuckMs: 600000,
        deadlineMs: 15000,
        ...overrides,
      },
      txs,
      metadata,
    );
    minters.push(minter);
    return {
      mint: new NftRunner(repo, minter, runnerOptions),
      sync: new NftSyncRunner(repo, minter, runnerOptions),
    };
  }

  async function enqueue() {
    const issued = await issuedTicket(context);
    await inbox.deliver(issued.message);
    return issued.message.data;
  }
  const pause = () => new Promise((resolve) => setTimeout(resolve, 15));
  async function drive(run: () => Promise<string>, until: string, limit = 20) {
    const seen: string[] = [];
    for (let i = 0; i < limit; i++) {
      seen.push(await run());
      if (seen.at(-1) === until) return seen;
      await pause();
    }
    throw new Error(`Never reached ${until}: ${seen.join(",")}`);
  }
  const mintRow = async (id: string) =>
    (await context.repo.pool.query("SELECT * FROM nft_mints WHERE ticket_id=$1", [id])).rows[0];
  const syncRow = async (id: string) =>
    (await context.repo.pool.query("SELECT * FROM nft_sync WHERE ticket_id=$1", [id])).rows[0];
  const sent = async (id: string) =>
    (
      await context.repo.pool.query(
        "SELECT kind,status,tx_hash FROM nft_chain_txs WHERE ticket_id=$1 ORDER BY nonce,created_at",
        [id],
      )
    ).rows;
  const ownerOf = (id: string) => contract.ownerOf(tokenIdOf(id)) as Promise<string>;

  async function resell(ticketId: string, from: string) {
    const to = randomUUID();
    await context.repo.pool.query("UPDATE tickets SET owner_user_id=$2 WHERE id=$1", [
      ticketId,
      to,
    ]);
    const message = newMessage(
      "TicketTransferred",
      {
        ticket_id: ticketId,
        from_user_id: from,
        to_user_id: to,
        secret_version: 2,
        resale_order_id: randomUUID(),
      },
      {},
    );
    await inbox.deliver(message);
    return { to, message };
  }
  async function refund(ticketId: string) {
    await context.repo.pool.query("UPDATE tickets SET status='REFUNDED' WHERE id=$1", [ticketId]);
    await inbox.deliver(
      newMessage("TicketRevoked", { ticket_id: ticketId, reason: "REFUNDED" }, {}),
    );
  }

  it("mints once to the custodial address and publishes no personal data", async () => {
    documents.length = 0;
    const ticket = await enqueue();
    const worker = workers();
    const seen = await drive(() => worker.mint.runOnce(), "MINTED");
    expect(seen).toContain("DEFERRED");
    const row = await mintRow(ticket.ticket_id);
    expect(row).toMatchObject({
      status: "MINTED",
      provider: "AMOY",
      attempts: 1,
      chain_id: 31337,
      contract_address: chain.contractAddress,
      token_id: tokenIdOf(ticket.ticket_id).toString(),
      metadata_uri: "ipfs://bafytest",
    });
    const holder = holderAddressOf(holderSecret, ticket.owner_user_id, ticket.ticket_id);
    expect(row.holder_address).toBe(holder);
    expect(await ownerOf(ticket.ticket_id)).toBe(holder);
    const history = await sent(ticket.ticket_id);
    expect(history).toEqual([{ kind: "MINT", status: "CONFIRMED", tx_hash: row.tx_hash }]);
    const published = JSON.stringify(documents);
    for (const secret of [ticket.ticket_id, ticket.owner_user_id, ticket.order_id])
      expect(published).not.toContain(secret);
    expect(published).toContain(ticket.event_id);
    expect(await worker.mint.runOnce()).toBe("IDLE");
  });

  it("sends one transaction per token with competing replicas and duplicate delivery", async () => {
    const first = await enqueue();
    const second = await enqueue();
    const replicas = [workers(), workers(), workers()];
    for (let round = 0; round < 30; round++) {
      await Promise.all(replicas.map((worker) => worker.mint.runOnce()));
      await pause();
    }
    for (const ticket of [first, second]) {
      expect((await mintRow(ticket.ticket_id)).status).toBe("MINTED");
      expect(await sent(ticket.ticket_id)).toHaveLength(1);
    }
  });

  it("does not spend attempts while the RPC is down, then recovers", async () => {
    const ticket = await enqueue();
    const worker = workers();
    chain.faults.down = true;
    for (let i = 0; i < 5; i++) {
      expect(await worker.mint.runOnce()).toBe("DEFERRED");
      await pause();
    }
    expect(await mintRow(ticket.ticket_id)).toMatchObject({
      status: "PENDING",
      attempts: 0,
      last_error: "RPC_UNAVAILABLE",
    });
    chain.faults.down = false;
    await drive(() => worker.mint.runOnce(), "MINTED");
  });

  it("rebroadcasts the recorded transaction after a lost send and a restart", async () => {
    const ticket = await enqueue();
    chain.faults.dropSends = 1;
    expect(await workers().mint.runOnce()).toBe("DEFERRED");
    const [recorded] = await sent(ticket.ticket_id);
    expect(recorded.status).toBe("SUBMITTED");
    expect(await chain.provider.getTransaction(recorded.tx_hash)).toBeNull();
    await pause();
    const restarted = workers();
    await drive(() => restarted.mint.runOnce(), "MINTED");
    expect((await mintRow(ticket.ticket_id)).tx_hash).toBe(recorded.tx_hash);
    expect(await sent(ticket.ticket_id)).toHaveLength(1);
  });

  it("replaces a stuck transaction with a higher fee and the same nonce", async () => {
    const ticket = await enqueue();
    chain.faults.dropSends = 1;
    await workers().mint.runOnce();
    await pause();
    const impatient = workers({ stuckMs: 1 });
    await drive(() => impatient.mint.runOnce(), "MINTED");
    const history = await sent(ticket.ticket_id);
    expect(history.map((tx) => tx.status)).toEqual(["REPLACED", "CONFIRMED"]);
    expect((await mintRow(ticket.ticket_id)).tx_hash).toBe(history[1].tx_hash);
  });

  it("waits for finality before reporting a mint", async () => {
    const ticket = await enqueue();
    const worker = workers();
    await chain.rpc("evm_mine");
    chain.faults.finalityLag = 3;
    for (let i = 0; i < 3; i++) {
      expect(await worker.mint.runOnce()).toBe("DEFERRED");
      await pause();
    }
    expect((await mintRow(ticket.ticket_id)).status).toBe("PENDING");
    for (let i = 0; i < 3; i++) await chain.rpc("evm_mine");
    await drive(() => worker.mint.runOnce(), "MINTED");
    expect(await sent(ticket.ticket_id)).toHaveLength(1);
  });

  it("resends the same transaction when a reorg drops it before finality", async () => {
    const ticket = await enqueue();
    const worker = workers();
    await chain.rpc("evm_mine");
    const snapshot = await chain.rpc("evm_snapshot");
    chain.faults.finalityLag = 3;
    await worker.mint.runOnce();
    const [recorded] = await sent(ticket.ticket_id);
    expect(await chain.provider.getTransactionReceipt(recorded.tx_hash)).not.toBeNull();
    await chain.rpc("evm_revert", [snapshot]);
    expect(await chain.provider.getTransactionReceipt(recorded.tx_hash)).toBeNull();
    chain.faults.finalityLag = 0;
    await pause();
    await drive(() => worker.mint.runOnce(), "MINTED");
    expect((await mintRow(ticket.ticket_id)).tx_hash).toBe(recorded.tx_hash);
  });

  it("moves the token on resale exactly once, including a duplicate event", async () => {
    const ticket = await enqueue();
    const worker = workers();
    await drive(() => worker.mint.runOnce(), "MINTED");
    const sale = await resell(ticket.ticket_id, ticket.owner_user_id);
    await inbox.deliver(sale.message);
    await drive(() => worker.sync.runOnce(), "SYNCED");
    expect(await ownerOf(ticket.ticket_id)).toBe(
      holderAddressOf(holderSecret, sale.to, ticket.ticket_id),
    );
    expect((await sent(ticket.ticket_id)).map((tx) => tx.kind)).toEqual(["MINT", "TRANSFER"]);
    expect(await syncRow(ticket.ticket_id)).toMatchObject({ revision: 1, synced_revision: 1 });
    // Event đến muộn với message_id mới: trạng thái đã đúng nên không gửi thêm giao dịch.
    await inbox.deliver({ ...sale.message, message_id: randomUUID() });
    await drive(() => worker.sync.runOnce(), "SYNCED");
    expect(await sent(ticket.ticket_id)).toHaveLength(2);
  });

  it("converges to the last owner when resold again while a transfer is in flight", async () => {
    const ticket = await enqueue();
    const worker = workers();
    await drive(() => worker.mint.runOnce(), "MINTED");
    await chain.rpc("evm_mine");
    chain.faults.finalityLag = 2;
    for (let i = 0; i < 2; i++) await chain.rpc("evm_mine");
    const first = await resell(ticket.ticket_id, ticket.owner_user_id);
    expect(await worker.sync.runOnce()).toBe("DEFERRED");
    const second = await resell(ticket.ticket_id, first.to);
    await pause();
    chain.faults.finalityLag = 0;
    await drive(() => worker.sync.runOnce(), "SYNCED");
    expect(await ownerOf(ticket.ticket_id)).toBe(
      holderAddressOf(holderSecret, second.to, ticket.ticket_id),
    );
  });

  it("flags a refunded ticket as revoked and ignores later transfers", async () => {
    const ticket = await enqueue();
    const worker = workers();
    await drive(() => worker.mint.runOnce(), "MINTED");
    await refund(ticket.ticket_id);
    await drive(() => worker.sync.runOnce(), "SYNCED");
    expect(await contract.revoked(tokenIdOf(ticket.ticket_id))).toBe(true);
    await resell(ticket.ticket_id, ticket.owner_user_id);
    await drive(() => worker.sync.runOnce(), "SYNCED");
    expect((await sent(ticket.ticket_id)).map((tx) => tx.kind)).toEqual(["MINT", "REVOKE"]);
  });

  it("revokes a ticket refunded before its mint finished", async () => {
    const ticket = await enqueue();
    await refund(ticket.ticket_id);
    const worker = workers();
    expect(await worker.sync.runOnce()).toBe("IDLE");
    await drive(() => worker.mint.runOnce(), "MINTED");
    await drive(() => worker.sync.runOnce(), "SYNCED");
    expect(await contract.revoked(tokenIdOf(ticket.ticket_id))).toBe(true);
  });

  it("never sends on the wrong chain or with an unauthorized wallet", async () => {
    const ticket = await enqueue();
    expect(await workers({ chainId: 80002 }).mint.runOnce()).toBe("DEFERRED");
    expect((await mintRow(ticket.ticket_id)).last_error).toBe("CHAIN_MISMATCH");
    await pause();
    const stranger = `0x${randomBytes(32).toString("hex")}`;
    expect(await workers({ privateKey: stranger }).mint.runOnce()).toBe("DEFERRED");
    expect((await mintRow(ticket.ticket_id)).last_error).toBe("WALLET_NOT_AUTHORIZED");
    expect(await sent(ticket.ticket_id)).toHaveLength(0);
  });
});
