# Run report — S-502 (phần testnet) NFT thật trên Polygon Amoy, mức cơ bản

- **Ngày:** 2026-12-13 · **Agent:** Claude Code · **Nhánh:** `feat/ticket-s502-nft-amoy` · **PR:** xem mô tả PR
- **Trạng thái:** Hoàn thành một phần. Mint + link explorer chạy thật trên EVM cục bộ; **chưa chạy trên Amoy** vì thiếu khóa/faucet/Pinata/RPC.

## 1. Kiểm tra điều kiện

- S-502 (mock), S-503, S-405 đã có trên main (`d640628`).
- Người giao việc nhắn "continue implement" khi chưa duyệt ADR; sau đó yêu cầu **mức áp dụng cơ bản** và chọn "Mint + link explorer". ADR-0037 ghi "Đề xuất", duyệt cùng PR.
- Lượt đầu đã cài bản đầy đủ (commit `d2461b2`, gồm chuyển/thu hồi on-chain, sổ giao dịch, finality, thay phí); lượt này rút gọn xuống mức cơ bản. Bản đầy đủ vẫn nằm trong lịch sử nhánh.
- `services/ticket` thuộc vùng Sơn, `apps/web` thuộc vùng Vũ: sửa theo yêu cầu của người giao việc, cần họ review.

## 2. Kế hoạch (mức cơ bản)

- `packages/nft-contracts`: contract ERC-721, script deploy, test Hardhat.
- `services/ticket`: migration mới cho `nft_mints`; `EvmMinter` chọn qua `NFT_PROVIDER`; Pinata; env; DTO + trang `/v1/verify` có link explorer.
- `apps/web`: link explorer ở trang tra cứu, sinh lại type API.
- Test: contract; adapter trên Hardhat node + PostgreSQL thật; mock cũ phải xanh.
- Ngoài phạm vi: chuyển NFT khi resale, thu hồi khi hoàn tiền/hủy sự kiện, finality/reorg, thay phí.

## 3. Đã làm

- Contract `VentixTicket` (ERC-721 + AccessControl): mint/chuyển/burn chỉ `PLATFORM_ROLE`; có sẵn `platformTransfer`, `revoke` (chưa nối vào luồng); 5 test.
- `EvmMinter` (ethers 6): kiểm tra chain/contract/quyền ví; hỏi `ownerOf` trước khi mint; ghi `tx_hash` ngay sau khi phát; chờ 1 xác nhận; trần phí; lỗi hạ tầng hoãn mà không tiêu `attempts` (`DeferError`).
- `PinataStore`: metadata công khai chỉ có tên chung và `event_id`.
- Env: `NFT_PROVIDER=MOCK|AMOY`, bắt buộc đủ biến khi AMOY + worker bật. Verify API/trang HTML/web có `explorer_url`.
- Migration `20261213000000_nft_chain_sync`: thêm 3 cột, nới CHECK; không sửa migration cũ.
- Lỗi lúc làm: Hardhat 2.30 yêu cầu Node ≥ 22 → ghim 2.28.6.

## 4. Quyết định và lệch so với spec

| Quyết định                         | Lý do                                                 | Tác động                                                         |
| ---------------------------------- | ----------------------------------------------------- | ---------------------------------------------------------------- |
| Mức cơ bản: chỉ mint + link        | Yêu cầu của người giao việc                           | NFT có thể lệch DB sau resale/hoàn tiền; DB vẫn là nguồn sự thật |
| Địa chỉ giữ hộ không có khóa riêng | Không phải bảo vệ khóa người dùng                     | Chuyển nhượng hoàn toàn do nền tảng                              |
| Hardhat 2.28.6                     | 2.30/3 cần Node 22+                                   | Nâng khi repo lên Node 22                                        |
| Không sửa `infra/compose`          | Vùng Tuấn; compose cố định `NFT_WORKER_ENABLED=false` | Chạy trong compose cần truyền biến (việc theo sau)               |
| Metadata không có `ticket_id`      | Giảm lộ định danh                                     | Tra token từ vé qua trang verify                                 |

## 5. Kiểm chứng (kết quả THẬT, Node 20.19.4, pnpm 9.15.9)

| Lệnh                                                                         | Kết quả                                                    |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `pnpm --filter @ticketing/nft-contracts test`                                | 5/5 pass                                                   |
| `pnpm --filter @ticketing/ticket lint` / `typecheck`                         | pass                                                       |
| `pnpm --filter @ticketing/ticket test`                                       | 40/40 pass (có test mới cho env và Pinata)                 |
| `pnpm --filter @ticketing/ticket test:int`                                   | 116/116 pass; `nft-chain` có 5 test trên Hardhat node thật |
| `pnpm --filter @ticketing/ticket test:conc`                                  | 16/16 pass                                                 |
| `pnpm build`, `pnpm lint`, `pnpm typecheck`, `pnpm format:check` (toàn repo) | xem bảng cập nhật cuối mục này                             |

Bao phủ `nft-chain`: mint một lần + không lộ PII; ba replica cạnh tranh chỉ mint một lần; RPC chết không tiêu lượt thử rồi phục hồi; nhận lại token đã mint trước đó (không mint hai lần, tìm đúng `tx_hash`); sai chain / ví không được cấp quyền thì không gửi giao dịch. `verify.int-spec` kiểm link explorer ở API và trang HTML.

**Không chạy được / chưa kiểm chứng:**

- Chưa chạy trên Amoy, chưa gọi Pinata thật (chưa có ví, POL, JWT); Pinata test bằng `fetch` giả theo tài liệu chính thức.
- Phí tip tối thiểu của Polygon: tài liệu đã tra không nêu, giữ mặc định 30 gwei, cần xác nhận khi chạy thật.
- `docker build` của `services/ticket` lỗi `prisma-generate` cả trên `main` (kiểm tra bằng worktree sạch): không do thay đổi này.
- `gen:api` trên main sinh lệch `finance.d.ts`; đã hoàn tác, ngoài phạm vi.
- Không chạy `make verify`/Kafka compose.

## 6. Tự review

- [x] Concurrency/atomic: hàng đợi SKIP LOCKED + version/lease; nhiều replica chỉ gây hoãn (xung đột nonce) chứ không mint đôi vì token là khóa duy nhất trên chuỗi.
- [x] Idempotency: kiểm token trước khi gửi; hash ghi trước khi chờ.
- [x] Outbox/Inbox: không đổi; không phát event mới.
- [x] Bảo mật/PII: không log lỗi chứa URL RPC/khóa; metadata allowlist; khóa chỉ qua env.
- [x] Env + `.env.example` + schema.
- [x] Log/metric: dùng metric/log mint sẵn có.
- [x] Không `any`/`console.log`; `!` non-null chỉ cho biến đã được schema đảm bảo.

## 7. Tài liệu đã cập nhật

ADR-0037, `docs/sequence/nft-mint.md`, README ticket và nft-contracts, OpenAPI ticket, `.env.example`. Chưa cập nhật `STATUS.md` (tránh xung đột; PR chờ duyệt).

## 8. Thay đổi hợp đồng / thư viện mới

- Hợp đồng sự kiện: không đổi.
- **CONTRACT CHANGE (additive):** OpenAPI `GET /v1/public/tickets/{ticketId}` thêm `nft.explorer_url` và `provider=AMOY`.
- Thư viện: `ethers@6` (ticket, MIT); `hardhat@2.28.6`, `@openzeppelin/contracts@5.6.1`, `@nomicfoundation/hardhat-ethers`, `hardhat-chai-matchers`, `chai@4` (dev, chỉ package contract). Không image Docker mới.

## 9. Việc cần người giao việc làm

| Việc                                                                  | Biến môi trường                                                               |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Tạo ví testnet mới chỉ dùng cho dự án                                 | `NFT_PRIVATE_KEY` (service), `NFT_DEPLOYER_PRIVATE_KEY` (deploy)              |
| Xin POL từ <https://faucet.polygon.technology/>                       | —                                                                             |
| RPC Amoy (công khai `https://polygon-amoy.drpc.org` hoặc khóa riêng)  | `NFT_RPC_URL`                                                                 |
| Deploy contract theo `packages/nft-contracts/README.md`, chép địa chỉ | `NFT_CONTRACT_ADDRESS`                                                        |
| Pinata JWT có quyền upload file                                       | `PINATA_JWT`                                                                  |
| Chuỗi ngẫu nhiên ≥ 32 ký tự                                           | `NFT_HOLDER_SECRET`                                                           |
| Bật                                                                   | `NFT_PROVIDER=AMOY`, `NFT_WORKER_ENABLED=true`, `TICKET_WORKERS_ENABLED=true` |

Việc theo sau: chuyển/thu hồi on-chain (lấy từ `d2461b2`); truyền biến NFT qua compose; xác nhận phí tối thiểu trên Amoy; khôi phục Docker build ticket.
