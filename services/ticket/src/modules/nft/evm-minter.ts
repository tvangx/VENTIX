import { createHmac } from "node:crypto";
import {
  Contract,
  FetchRequest,
  getAddress,
  id as keccakText,
  isCallException,
  JsonRpcProvider,
  keccak256,
  Network,
  Transaction,
  Wallet,
} from "ethers";
import { DeferError, IChainSync, IMinter, MintRequest, MintResult, SyncRequest } from "./minter";
import { NftTxRepository, SignedTx, TxKind, TxRow } from "./nft-tx.repository";
import { IMetadataStore } from "./pinata";

const ABI = [
  "function mint(address to, uint256 tokenId, string uri)",
  "function platformTransfer(address to, uint256 tokenId)",
  "function revoke(uint256 tokenId)",
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function tokenURI(uint256 tokenId) view returns (string)",
  "function revoked(uint256 tokenId) view returns (bool)",
  "function PLATFORM_ROLE() view returns (bytes32)",
  "function hasRole(bytes32 role, address account) view returns (bool)",
  "error ERC721NonexistentToken(uint256 tokenId)",
];

export interface EvmOptions {
  rpcUrl: string;
  chainId: number;
  contractAddress: string;
  privateKey: string;
  holderSecret: string;
  minPriorityFeeGwei: number;
  maxFeeGwei: number;
  pendingDelayMs: number;
  stuckMs: number;
  deadlineMs: number;
}

export function tokenIdOf(ticketId: string): bigint {
  return BigInt(keccakText(`ventix:ticket:${ticketId.toLowerCase()}`));
}

/** Địa chỉ giữ hộ: không tồn tại khóa riêng, chỉ nền tảng chuyển được token (ADR-0037). */
export function holderAddressOf(secret: string, userId: string, ticketId: string): string {
  const digest = createHmac("sha256", secret)
    .update(`${userId.toLowerCase()}:${ticketId.toLowerCase()}`)
    .digest();
  return getAddress(`0x${keccak256(digest).slice(-40)}`);
}

type Tag = "latest" | "finalized";
interface TokenState {
  owner: string;
  revoked: boolean;
}

export class EvmMinter implements IMinter, IChainSync {
  private readonly provider: JsonRpcProvider;
  private readonly wallet: Wallet;
  private readonly contract: Contract;
  private checked = false;

  constructor(
    private readonly options: EvmOptions,
    private readonly txs: NftTxRepository,
    private readonly metadata: IMetadataStore,
  ) {
    const request = new FetchRequest(options.rpcUrl);
    request.timeout = options.deadlineMs;
    this.provider = new JsonRpcProvider(request, Network.from(options.chainId), {
      staticNetwork: true,
      cacheTimeout: -1,
      batchMaxCount: 1,
    });
    this.wallet = new Wallet(options.privateKey);
    this.contract = new Contract(options.contractAddress, ABI, this.provider);
  }

  destroy(): void {
    this.provider.destroy();
  }

  mint(request: MintRequest, signal: AbortSignal): Promise<MintResult> {
    return this.guard(signal, async () => {
      const tokenId = tokenIdOf(request.ticketId);
      const holder = holderAddressOf(
        this.options.holderSecret,
        request.ownerUserId,
        request.ticketId,
      );
      await this.converge(
        request.ticketId,
        "MINT",
        async (tag) => (await this.state(tokenId, tag)) !== null,
        async () => {
          // Chỉ dữ liệu công khai: không mã vé, chủ vé, ghế, QR hay secret.
          const uri = await this.metadata.put(
            `ventix-event-${request.metadata.event_id}.json`,
            {
              name: request.metadata.name,
              description: "Giấy chứng nhận vé VENTIX. Không thay cho mã QR khi vào cửa.",
              attributes: [{ trait_type: "event_id", value: request.metadata.event_id }],
            },
            signal,
          );
          return this.encode("mint", [holder, tokenId, uri]);
        },
      );
      const state = await this.state(tokenId, "finalized");
      const uri = (await this.contract.tokenURI(tokenId, { blockTag: "finalized" })) as string;
      return {
        provider: "AMOY",
        tokenId: tokenId.toString(),
        txHash: await this.txs.confirmedMintHash(request.ticketId),
        metadataUri: uri,
        mockReference: null,
        chain: {
          chainId: this.options.chainId,
          contractAddress: this.options.contractAddress,
          holderAddress: state!.owner,
        },
      };
    });
  }

  sync(request: SyncRequest, signal: AbortSignal): Promise<void> {
    return this.guard(signal, async () => {
      const tokenId = tokenIdOf(request.ticketId);
      const current = await this.state(tokenId, "finalized");
      if (!current) throw new DeferError("TOKEN_NOT_FINAL", this.options.pendingDelayMs);
      // Token đã thu hồi bị contract khóa: không còn gì để làm.
      if (current.revoked) return;
      if (request.revoked) {
        await this.converge(
          request.ticketId,
          "REVOKE",
          async (tag) => (await this.state(tokenId, tag))?.revoked === true,
          async () => this.encode("revoke", [tokenId]),
        );
        return;
      }
      const holder = holderAddressOf(
        this.options.holderSecret,
        request.ownerUserId,
        request.ticketId,
      );
      await this.converge(
        request.ticketId,
        "TRANSFER",
        async (tag) => (await this.state(tokenId, tag))?.owner === holder,
        async () => this.encode("platformTransfer", [holder, tokenId]),
      );
    });
  }

  private encode(method: string, args: unknown[]): string {
    return this.contract.interface.encodeFunctionData(method, args);
  }

  /** Lỗi mạng/RPC và quá hạn là tạm thời; chỉ revert của contract và lỗi từ chối rõ ràng tiêu lượt thử. */
  private async guard<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const deadline = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new DeferError("RPC_TIMEOUT", this.options.pendingDelayMs)),
          this.options.deadlineMs,
        );
      });
      return await Promise.race([this.verifyChain().then(work), deadline]);
    } catch (error) {
      if (error instanceof DeferError) throw error;
      if (isCallException(error)) throw new Error("CONTRACT_REVERTED");
      if (error instanceof Error && error.message === "IPFS_REJECTED") throw error;
      throw new DeferError("RPC_UNAVAILABLE", this.options.pendingDelayMs);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Không phát gì nếu sai chain, sai địa chỉ contract hoặc ví chưa được cấp quyền. */
  private async verifyChain(): Promise<void> {
    if (this.checked) return;
    const chainId = BigInt((await this.provider.send("eth_chainId", [])) as string);
    if (chainId !== BigInt(this.options.chainId))
      throw new DeferError("CHAIN_MISMATCH", this.options.pendingDelayMs);
    if ((await this.provider.getCode(this.options.contractAddress)) === "0x")
      throw new DeferError("CONTRACT_NOT_FOUND", this.options.pendingDelayMs);
    const role = (await this.contract.PLATFORM_ROLE()) as string;
    if (!(await this.contract.hasRole(role, this.wallet.address)))
      throw new DeferError("WALLET_NOT_AUTHORIZED", this.options.pendingDelayMs);
    this.checked = true;
  }

  private async state(tokenId: bigint, blockTag: Tag): Promise<TokenState | null> {
    try {
      const owner = (await this.contract.ownerOf(tokenId, { blockTag })) as string;
      const revoked = (await this.contract.revoked(tokenId, { blockTag })) as boolean;
      return { owner, revoked };
    } catch (error) {
      if (
        isCallException(error) &&
        error.data &&
        this.contract.interface.parseError(error.data)?.name === "ERC721NonexistentToken"
      )
        return null;
      throw error;
    }
  }

  /**
   * Trả về khi trạng thái mong muốn đã final; ngược lại gửi tối đa một giao dịch rồi hoãn.
   * Còn giao dịch của chính vé này đang bay thì chưa được kết luận: nó có thể đổi trạng thái sau đó.
   */
  private async converge(
    ticketId: string,
    kind: TxKind,
    done: (tag: Tag) => Promise<boolean>,
    build: () => Promise<string>,
  ): Promise<void> {
    const pending = await this.settle();
    const wait = (code: string) => new DeferError(code, this.options.pendingDelayMs);
    if (pending?.ticket_id === ticketId.toLowerCase()) throw wait("TX_PENDING");
    if (await done("finalized")) {
      if (await done("latest")) return;
      throw wait("AWAITING_FINALITY");
    }
    if (await done("latest")) throw wait("AWAITING_FINALITY");
    if (pending) throw wait("QUEUE_BUSY");
    await this.send(ticketId, kind, await build());
    throw wait("TX_SENT");
  }

  /** Đối chiếu giao dịch đang bay; trả về nó nếu vẫn chưa final. */
  private async settle(): Promise<TxRow | null> {
    const { chainId, stuckMs } = this.options;
    const row = await this.txs.inflight(chainId, this.wallet.address);
    if (!row) return null;
    for (const signed of await this.txs.sameNonce(chainId, this.wallet.address, row.nonce)) {
      const receipt = await this.provider.getTransactionReceipt(signed.tx_hash);
      if (!receipt) continue;
      const finalized = await this.provider.getBlock("finalized");
      if (!finalized || receipt.blockNumber > finalized.number) return row;
      await this.txs.settle(
        row.id,
        signed.id,
        receipt.status === 1 ? "CONFIRMED" : "REVERTED",
        receipt.blockNumber,
      );
      return null;
    }
    // Nonce đã bị một giao dịch ngoài sổ dùng mất: bỏ bản này, trạng thái chuỗi sẽ quyết định gửi lại.
    if ((await this.provider.getTransactionCount(this.wallet.address, "finalized")) > row.nonce) {
      await this.txs.settle(row.id, null, "REPLACED", null);
      return null;
    }
    if (Date.now() - row.submitted_at.getTime() > stuckMs) await this.bump(row);
    else await this.broadcast(row.raw_tx);
    return row;
  }

  /** Giao dịch kẹt do phí thấp: ký lại cùng nonce với phí cao hơn, không vượt trần. */
  private async bump(row: TxRow): Promise<void> {
    const old = Transaction.from(row.raw_tx);
    const market = await this.fees();
    const higher = (previous: bigint, current: bigint) =>
      current > (previous * 125n) / 100n ? current : (previous * 125n) / 100n;
    const maxFeePerGas = higher(old.maxFeePerGas!, market.maxFeePerGas);
    if (maxFeePerGas > this.cap()) {
      await this.broadcast(row.raw_tx);
      return;
    }
    const signed = await this.sign(row.ticket_id, row.kind, {
      nonce: row.nonce,
      data: old.data,
      gasLimit: old.gasLimit,
      maxFeePerGas,
      maxPriorityFeePerGas: higher(old.maxPriorityFeePerGas!, market.maxPriorityFeePerGas),
    });
    if (await this.txs.replace(row.id, signed)) await this.broadcast(signed.rawTx);
  }

  private cap(): bigint {
    return BigInt(this.options.maxFeeGwei) * 1_000_000_000n;
  }

  private async fees(): Promise<{ maxFeePerGas: bigint; maxPriorityFeePerGas: bigint }> {
    const block = await this.provider.getBlock("latest");
    const suggested = BigInt((await this.provider.send("eth_maxPriorityFeePerGas", [])) as string);
    const floor = BigInt(this.options.minPriorityFeeGwei) * 1_000_000_000n;
    const tip = suggested > floor ? suggested : floor;
    return { maxFeePerGas: (block?.baseFeePerGas ?? 0n) * 2n + tip, maxPriorityFeePerGas: tip };
  }

  private async sign(
    ticketId: string,
    kind: TxKind,
    tx: {
      nonce: number;
      data: string;
      gasLimit: bigint;
      maxFeePerGas: bigint;
      maxPriorityFeePerGas: bigint;
    },
  ): Promise<SignedTx> {
    const rawTx = await this.wallet.signTransaction({
      ...tx,
      type: 2,
      chainId: this.options.chainId,
      to: this.options.contractAddress,
      value: 0n,
    });
    return {
      ticketId,
      kind,
      chainId: this.options.chainId,
      wallet: this.wallet.address,
      nonce: tx.nonce,
      txHash: Transaction.from(rawTx).hash!,
      rawTx,
    };
  }

  /** Ghi sổ trước, phát sau: crash ở giữa chỉ dẫn tới phát lại đúng giao dịch đã ký. */
  private async send(ticketId: string, kind: TxKind, data: string): Promise<void> {
    const fees = await this.fees();
    if (fees.maxFeePerGas > this.cap())
      throw new DeferError("GAS_ABOVE_CAP", this.options.pendingDelayMs);
    const gas = await this.provider.estimateGas({
      from: this.wallet.address,
      to: this.options.contractAddress,
      data,
    });
    const nonce = await this.provider.getTransactionCount(this.wallet.address, "pending");
    const signed = await this.sign(ticketId, kind, {
      nonce,
      data,
      gasLimit: (gas * 12n) / 10n,
      ...fees,
    });
    if (await this.txs.insert(signed)) await this.broadcast(signed.rawTx);
  }

  private async broadcast(rawTx: string): Promise<void> {
    try {
      await this.provider.broadcastTransaction(rawTx);
    } catch {
      // "already known" hoặc RPC lỗi: giao dịch còn trong sổ, lượt sau phát lại.
    }
  }
}
