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
  Wallet,
} from "ethers";
import { DeferError, IMinter, MintRequest, MintResult } from "./minter";
import { IMetadataStore } from "./pinata";

const ABI = [
  "function mint(address to, uint256 tokenId, string uri)",
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function tokenURI(uint256 tokenId) view returns (string)",
  "function PLATFORM_ROLE() view returns (bytes32)",
  "function hasRole(bytes32 role, address account) view returns (bool)",
  "event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)",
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
  deadlineMs: number;
}

/** Ghi hash giao dịch đã phát; không bắt buộc cho tính đúng, chỉ để lần thử lại chờ đúng giao dịch. */
export interface TxRecorder {
  recordTx(job: { id: string; version: number }, txHash: string): Promise<void>;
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

/**
 * Mint một lần cho mỗi vé. Idempotent bằng cách hỏi chuỗi trước: token đã tồn tại nghĩa là xong.
 * Mức cơ bản: chờ 1 xác nhận, không thay phí giao dịch kẹt, không chuyển/thu hồi on-chain.
 */
export class EvmMinter implements IMinter {
  private readonly provider: JsonRpcProvider;
  private readonly wallet: Wallet;
  private readonly contract: Contract;
  private checked = false;

  constructor(
    private readonly options: EvmOptions,
    private readonly recorder: TxRecorder,
    private readonly metadata: IMetadataStore,
  ) {
    const request = new FetchRequest(options.rpcUrl);
    request.timeout = options.deadlineMs;
    this.provider = new JsonRpcProvider(request, Network.from(options.chainId), {
      staticNetwork: true,
      cacheTimeout: -1,
      batchMaxCount: 1,
    });
    this.wallet = new Wallet(options.privateKey, this.provider);
    this.contract = new Contract(options.contractAddress, ABI, this.wallet);
  }

  destroy(): void {
    this.provider.destroy();
  }

  async mint(request: MintRequest, signal: AbortSignal): Promise<MintResult> {
    signal.throwIfAborted();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const deadline = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new DeferError("RPC_TIMEOUT", this.options.pendingDelayMs)),
          this.options.deadlineMs,
        );
      });
      return await Promise.race([
        this.verifyChain().then(() => this.run(request, signal)),
        deadline,
      ]);
    } catch (error) {
      if (error instanceof DeferError) throw error;
      if (isCallException(error)) throw new Error("CONTRACT_REVERTED");
      if (error instanceof Error && error.message === "IPFS_REJECTED") throw error;
      // Lỗi mạng/RPC, nonce, phí: tạm thời, không tiêu lượt thử.
      throw new DeferError("RPC_UNAVAILABLE", this.options.pendingDelayMs);
    } finally {
      clearTimeout(timer);
    }
  }

  private async run(request: MintRequest, signal: AbortSignal): Promise<MintResult> {
    const tokenId = tokenIdOf(request.ticketId);
    const holder = holderAddressOf(
      this.options.holderSecret,
      request.ownerUserId,
      request.ticketId,
    );
    let owner = await this.ownerOf(tokenId);
    if (!owner) {
      await this.awaitRecorded(request.knownTxHash);
      const uri = await this.metadata.put(
        `ventix-event-${request.metadata.event_id}.json`,
        {
          // Chỉ dữ liệu công khai: không mã vé, chủ vé, ghế, QR hay secret.
          name: request.metadata.name,
          description: "Giấy chứng nhận vé VENTIX. Không thay cho mã QR khi vào cửa.",
          attributes: [{ trait_type: "event_id", value: request.metadata.event_id }],
        },
        signal,
      );
      const fees = await this.fees();
      const sent = await this.contract.mint(holder, tokenId, uri, fees);
      if (request.job) await this.recorder.recordTx(request.job, sent.hash);
      await sent.wait(1);
      owner = await this.ownerOf(tokenId);
      if (!owner) throw new DeferError("AWAITING_BLOCK", this.options.pendingDelayMs);
    }
    return {
      provider: "AMOY",
      tokenId: tokenId.toString(),
      txHash: request.knownTxHash ?? (await this.findMintTx(tokenId)),
      metadataUri: (await this.contract.tokenURI(tokenId)) as string,
      mockReference: null,
      chain: {
        chainId: this.options.chainId,
        contractAddress: this.options.contractAddress,
        holderAddress: owner,
      },
    };
  }

  /** Lần thử trước đã phát giao dịch mà chưa thấy token: chờ nó thay vì phát thêm giao dịch thứ hai. */
  private async awaitRecorded(hash: string | null | undefined): Promise<void> {
    if (!hash) return;
    const receipt = await this.provider.getTransactionReceipt(hash);
    if (!receipt) {
      const tx = await this.provider.getTransaction(hash);
      if (tx) throw new DeferError("TX_PENDING", this.options.pendingDelayMs);
    }
  }

  /** Token mint trước đó mà sổ DB không còn hash (mất giữa chừng): tìm lại theo sự kiện Transfer. */
  private async findMintTx(tokenId: bigint): Promise<string | null> {
    try {
      const logs = await this.contract.queryFilter(
        this.contract.filters.Transfer(null, null, tokenId),
      );
      return logs[0]?.transactionHash ?? null;
    } catch {
      return null;
    }
  }

  private async ownerOf(tokenId: bigint): Promise<string | null> {
    try {
      return (await this.contract.ownerOf(tokenId)) as string;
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

  private async fees(): Promise<{ maxFeePerGas: bigint; maxPriorityFeePerGas: bigint }> {
    const block = await this.provider.getBlock("latest");
    const suggested = BigInt((await this.provider.send("eth_maxPriorityFeePerGas", [])) as string);
    const floor = BigInt(this.options.minPriorityFeeGwei) * 1_000_000_000n;
    const tip = suggested > floor ? suggested : floor;
    const maxFeePerGas = (block?.baseFeePerGas ?? 0n) * 2n + tip;
    if (maxFeePerGas > BigInt(this.options.maxFeeGwei) * 1_000_000_000n)
      throw new DeferError("GAS_ABOVE_CAP", this.options.pendingDelayMs);
    return { maxFeePerGas, maxPriorityFeePerGas: tip };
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
}
