# @ticketing/nft-contracts

Contract `VentixTicket` (ERC-721, ADR-0037). Hardhat 2 vì repo dùng Node 20.

```bash
pnpm --filter @ticketing/nft-contracts build   # tải solc 0.8.28 lần đầu
pnpm --filter @ticketing/nft-contracts test
```

## Deploy lên Amoy

Đặt trong shell (không ghi vào file trong repo), rồi deploy:

```powershell
$env:NFT_RPC_URL = "https://polygon-amoy.drpc.org"
```

```powershell
$env:NFT_DEPLOYER_PRIVATE_KEY = Read-Host "Khóa ví testnet"
```

```powershell
pnpm --filter @ticketing/nft-contracts deploy:amoy
```

`NFT_PLATFORM_ADDRESS` (tùy chọn) là ví mà `ticket-service` dùng; để trống thì là ví deploy. Chép `NFT_CONTRACT_ADDRESS` in ra vào cấu hình của `ticket-service`.
