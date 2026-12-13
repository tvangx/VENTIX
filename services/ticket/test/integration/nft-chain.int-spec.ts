import { randomBytes } from "node:crypto";
import { Contract, JsonRpcProvider, Wallet } from "ethers";
import {
  EvmMinter,
  EvmOptions,
  holderAddressOf,
  tokenIdOf,
} from "../../src/modules/nft/evm-minter";
import { NftRunner } from "../../src/modules/nft/nft-runner";
import { NftRepository } from "../../src/modules/nft/nft.repository";
import { IMetadataStore } from "../../src/modules/nft/pinata";
import { startChain } from "../support/chain";
import { issuedTicket, nftInbox } from "../support/nft";
import { fixture } from "../support/ticket";

describe("ADR-0037 NFT mint on a real EVM node", () => {
  let context: Awaited<ReturnType<typeof fixture>>;
  let chain: Awaited<ReturnType<typeof startChain>>;
  let repo: NftRepository;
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
  };

  beforeAll(async () => {
    context = await fixture();
    chain = await startChain();
    repo = new NftRepository(context.repo);
    contract = new Contract(chain.contractAddress, chain.abi, chain.provider);
  });
  beforeEach(async () => {
    chain.faults.down = false;
    await context.repo.pool.query("DELETE FROM nft_mints");
    inbox = nftInbox(context);
  });
  afterAll(async () => {
    minters.forEach((minter) => minter.destroy());
    await chain?.close();
    await context?.close();
  });

  function worker(overrides: Partial<EvmOptions> = {}) {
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
        deadlineMs: 15000,
        ...overrides,
      },
      repo,
      metadata,
    );
    minters.push(minter);
    return new NftRunner(repo, minter, runnerOptions);
  }

  async function enqueue() {
    const issued = await issuedTicket(context);
    await inbox.deliver(issued.message);
    return issued.message.data;
  }
  const pause = () => new Promise((resolve) => setTimeout(resolve, 15));
  async function drive(run: () => Promise<string>, limit = 20) {
    const seen: string[] = [];
    for (let i = 0; i < limit; i++) {
      seen.push(await run());
      if (seen.at(-1) === "MINTED") return seen;
      await pause();
    }
    throw new Error(`Never minted: ${seen.join(",")}`);
  }
  const mintRow = async (id: string) =>
    (await context.repo.pool.query("SELECT * FROM nft_mints WHERE ticket_id=$1", [id])).rows[0];
  const transfers = async (id: string) =>
    (await contract.queryFilter(contract.filters.Transfer(null, null, tokenIdOf(id)))).length;

  it("mints once to the custodial address and publishes no personal data", async () => {
    documents.length = 0;
    const ticket = await enqueue();
    await drive(() => worker().runOnce());
    const row = await mintRow(ticket.ticket_id);
    const holder = holderAddressOf(holderSecret, ticket.owner_user_id, ticket.ticket_id);
    expect(row).toMatchObject({
      status: "MINTED",
      provider: "AMOY",
      attempts: 1,
      chain_id: 31337,
      contract_address: chain.contractAddress,
      holder_address: holder,
      token_id: tokenIdOf(ticket.ticket_id).toString(),
      metadata_uri: "ipfs://bafytest",
    });
    expect(row.tx_hash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(await contract.ownerOf(tokenIdOf(ticket.ticket_id))).toBe(holder);
    const published = JSON.stringify(documents);
    for (const secret of [ticket.ticket_id, ticket.owner_user_id, ticket.order_id])
      expect(published).not.toContain(secret);
    expect(published).toContain(ticket.event_id);
    expect(await worker().runOnce()).toBe("IDLE");
  });

  it("mints each token once with competing replicas", async () => {
    const tickets = [await enqueue(), await enqueue()];
    const replicas = [worker(), worker(), worker()];
    for (let round = 0; round < 30; round++) {
      await Promise.all(replicas.map((replica) => replica.runOnce()));
      await pause();
    }
    for (const ticket of tickets) {
      expect((await mintRow(ticket.ticket_id)).status).toBe("MINTED");
      expect(await transfers(ticket.ticket_id)).toBe(1);
    }
  });

  it("does not spend attempts while the RPC is down, then recovers", async () => {
    const ticket = await enqueue();
    const runner = worker();
    chain.faults.down = true;
    for (let i = 0; i < 5; i++) {
      expect(await runner.runOnce()).toBe("DEFERRED");
      await pause();
    }
    expect(await mintRow(ticket.ticket_id)).toMatchObject({
      status: "PENDING",
      attempts: 0,
      last_error: "RPC_UNAVAILABLE",
    });
    chain.faults.down = false;
    await drive(() => runner.runOnce());
  });

  it("adopts a token minted before the job finished instead of minting twice", async () => {
    const ticket = await enqueue();
    const signer = new Wallet(chain.privateKey, new JsonRpcProvider(chain.url));
    const direct = await new Contract(chain.contractAddress, chain.abi, signer).mint(
      holderAddressOf(holderSecret, ticket.owner_user_id, ticket.ticket_id),
      tokenIdOf(ticket.ticket_id),
      "ipfs://bafytest",
    );
    await direct.wait();
    await drive(() => worker().runOnce());
    expect((await mintRow(ticket.ticket_id)).tx_hash).toBe(direct.hash);
    expect(await transfers(ticket.ticket_id)).toBe(1);
    signer.provider?.destroy();
  });

  it("never sends on the wrong chain or with an unauthorized wallet", async () => {
    const ticket = await enqueue();
    expect(await worker({ chainId: 80002 }).runOnce()).toBe("DEFERRED");
    expect((await mintRow(ticket.ticket_id)).last_error).toBe("CHAIN_MISMATCH");
    await pause();
    const stranger = `0x${randomBytes(32).toString("hex")}`;
    expect(await worker({ privateKey: stranger }).runOnce()).toBe("DEFERRED");
    expect((await mintRow(ticket.ticket_id)).last_error).toBe("WALLET_NOT_AUTHORIZED");
    expect(await transfers(ticket.ticket_id)).toBe(0);
  });
});
