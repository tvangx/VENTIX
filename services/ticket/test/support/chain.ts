import { ChildProcess, execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer, Server } from "node:http";
import { AddressInfo } from "node:net";
import path from "node:path";
import { ContractFactory, JsonRpcProvider, Wallet } from "ethers";

/** Chạy Hardhat node thật từ packages/nft-contracts (không thêm image Docker, không khóa nào trong repo). */
const root = path.resolve(__dirname, "../../../../packages/nft-contracts");

interface RpcCall {
  id: number;
  method: string;
  params: unknown[];
}

/** Proxy chèn lỗi: RPC chết, mất broadcast và finality đến chậm (Hardhat coi latest là finalized). */
export interface Faults {
  down: boolean;
  dropSends: number;
  finalityLag: number;
}

export async function startChain() {
  const cli = require.resolve("hardhat/internal/cli/bootstrap", { paths: [root] });
  execFileSync(process.execPath, [cli, "compile"], { cwd: root, stdio: "pipe" });
  const port = 20000 + Math.floor(Math.random() * 20000);
  const node: ChildProcess = spawn(process.execPath, [cli, "node", "--port", String(port)], {
    cwd: root,
    stdio: "ignore",
  });
  const upstream = `http://127.0.0.1:${port}`;
  const rpc = async (method: string, params: unknown[] = []): Promise<unknown> => {
    const response = await fetch(upstream, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const body = (await response.json()) as { result?: unknown; error?: { message: string } };
    if (body.error) throw new Error(body.error.message);
    return body.result;
  };
  const deadline = Date.now() + 60000;
  for (;;) {
    try {
      await rpc("eth_chainId");
      break;
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }

  const faults: Faults = { down: false, dropSends: 0, finalityLag: 0 };
  const proxy: Server = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk) => (text += chunk));
    request.on("end", async () => {
      if (faults.down) {
        response.writeHead(503).end("down");
        return;
      }
      const call = JSON.parse(text) as RpcCall;
      if (call.method === "eth_sendRawTransaction" && faults.dropSends > 0) {
        faults.dropSends--;
        response.writeHead(503).end("lost");
        return;
      }
      if (faults.finalityLag > 0) {
        const latest = Number((await rpc("eth_blockNumber")) as string);
        const final = `0x${Math.max(latest - faults.finalityLag, 0).toString(16)}`;
        call.params = call.params.map((param) => (param === "finalized" ? final : param));
      }
      const forwarded = await fetch(upstream, {
        method: "POST",
        body: JSON.stringify(call),
        headers: { "content-type": "application/json" },
      });
      response.writeHead(forwarded.status, { "content-type": "application/json" });
      response.end(await forwarded.text());
    });
  });
  await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));

  const provider = new JsonRpcProvider(upstream, undefined, { cacheTimeout: -1 });
  const wallet = Wallet.createRandom();
  await rpc("hardhat_setBalance", [wallet.address, "0x3635c9adc5dea00000"]);
  const artifact = JSON.parse(
    readFileSync(path.join(root, "artifacts/contracts/VentixTicket.sol/VentixTicket.json"), "utf8"),
  );
  const factory = new ContractFactory(artifact.abi, artifact.bytecode, wallet.connect(provider));
  const contract = await factory.deploy(wallet.address, wallet.address);
  await contract.waitForDeployment();

  return {
    rpc,
    faults,
    provider,
    url: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`,
    privateKey: wallet.privateKey,
    wallet: wallet.address,
    contractAddress: await contract.getAddress(),
    abi: artifact.abi,
    async close() {
      provider.destroy();
      proxy.closeAllConnections();
      await new Promise((resolve) => proxy.close(resolve));
      node.kill();
    },
  };
}
