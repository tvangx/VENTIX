# Run report — S-502 (phần testnet) NFT thật trên Polygon Amoy

- **Ngày:** 2026-12-13 · **Agent:** Claude Code · **Nhánh:** `feat/ticket-s502-nft-amoy` · **PR:** xem mô tả PR
- **Trạng thái:** Hoàn thành một phần. Code và test chạy thật trên EVM cục bộ; **chưa chạy trên Amoy** vì thiếu khóa/faucet/Pinata/RPC.

## 1. Kiểm tra điều kiện

- S-502 (mock), S-503, S-405 đã có trên main (`d640628`).
- Người giao việc yêu cầu dừng sau bước ADR, rồi nhắn "continue implement" khi lượt đang chạy. Cài đặt theo năm quyết định đề xuất; ADR-0037 vẫn ghi "Đề xuất" và duyệt cùng PR. Mặc định vẫn là MOCK nên có thể đổi hướng mà không ảnh hưởng chạy hiện tại.
- `services/ticket` thuộc vùng Sơn, `apps/web` thuộc vùng Vũ: sửa theo yêu cầu của người giao việc, cần họ review.

## 2. Kế hoạch (viết trước khi code)

- `packages/nft-contracts`: `VentixTicket.sol`, script deploy, test Hardhat.
- `services/ticket`: migration mới; adapter `AMOY`; Pinata; runner đồng bộ transfer/revoke; env; DTO + trang `/v1/verify`.
- `apps/web`: link explorer ở trang tra cứu, sinh lại type API.
- Test: contract; adapter trên Hardhat node + PostgreSQL thật; test mock cũ phải xanh.
- Tài liệu: ADR-0037, sequence, README, `.env.example`.
- Rủi ro: chưa có khóa/faucet/Pinata; solc tải từ binaries.soliditylang.org khi build.

## 3. Đã làm

- Contract `VentixTicket` (ERC-721 + AccessControl): mint/chuyển/burn chỉ `PLATFORM_ROLE`; `revoke` đặt cờ và khóa chuyển; 5 test.
- `EvmMinter` (ethers 6): ký và ghi sổ trước khi phát, một giao dịch đang bay mỗi ví, đợi block `finalized`, thay phí khi kẹt, kiểm tra chain/contract/quyền ví trước khi gửi, trần phí.
- `nft_sync` + `NftSyncRunner`: `TicketTransferred`/`TicketRevoked` chỉ đánh dấu cần đồng bộ; worker hội tụ về trạng thái trong DB.
- `DeferError`: lỗi hạ tầng và đang chờ không tiêu `attempts` (mint và sync).
- `PinataStore`: upload metadata công khai, chỉ tên chung và `event_id`.
- Env: `NFT_PROVIDER=MOCK|AMOY`, bắt buộc đủ biến khi AMOY + worker bật. Verify API/trang HTML/web có `explorer_url`.
- Lỗi lúc làm: Hardhat 2.30 yêu cầu Node ≥ 22 (EDR 0.26), repo dùng Node 20 → ghim Hardhat 2.28.6.

## 4. Quyết định và lệch so với spec

| Quyết định                                       | Lý do                                                      | Tác động                                                |
| ------------------------------------------------ | ---------------------------------------------------------- | ------------------------------------------------------- |
| Hội tụ trạng thái thay vì hàng đợi theo thao tác | Chống trùng/đảo thứ tự, ít bảng                            | Nhiều lần bán lại liên tiếp chỉ ghi một giao dịch cuối  |
| Địa chỉ giữ hộ không có khóa riêng               | Không phải bảo vệ khóa người dùng                          | Chuyển nhượng hoàn toàn do nền tảng                     |
| Hardhat 2.28.6, không dùng 3                     | Hardhat 3 cần Node 22+                                     | Cập nhật khi repo lên Node 22                           |
| Không sửa `infra/compose`                        | Vùng Tuấn; compose đang cố định `NFT_WORKER_ENABLED=false` | Muốn chạy trong compose cần truyền biến (việc theo sau) |
| Metadata không có `ticket_id`                    | Giảm lộ định danh; một JSON mỗi sự kiện                    | Tra token từ vé qua trang verify                        |

## 5. Kiểm chứng (kết quả THẬT, Node 20.19.4, pnpm 9.15.9)

| Lệnh                                                    | Kết quả                                                                                                                                                    |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter @ticketing/nft-contracts test`           | 5/5 pass                                                                                                                                                   |
| `pnpm --filter @ticketing/ticket lint` / `typecheck`    | pass                                                                                                                                                       |
| `pnpm --filter @ticketing/ticket test`                  | 40/40 pass (gồm 4 test mới cho env và Pinata)                                                                                                              |
| `pnpm --filter @ticketing/ticket test:int`              | 18/19 file đầu pass, `verify` thất bại do thiếu `explorer_url` trong kỳ vọng cũ; đã sửa, chạy lại `verify` 10/10; `nft-chain` 12/12 trên Hardhat node thật |
| `pnpm --filter @ticketing/ticket test:conc`             | 16/16 pass                                                                                                                                                 |
| `pnpm --filter @ticketing/web test`                     | 464/464 pass                                                                                                                                               |
| `pnpm build`, `pnpm lint`, `pnpm typecheck` (toàn repo) | pass                                                                                                                                                       |
| `pnpm format:check`                                     | chỉ báo run report này, đã format lại                                                                                                                      |

Bao phủ `nft-chain`: mint một lần + không lộ PII; ba replica cạnh tranh; RPC chết không tiêu lượt; mất broadcast + khởi động lại; thay phí giao dịch kẹt; chờ finality; reorg; chuyển khi bán lại (kể cả event trùng, bán lại hai lần khi giao dịch đang bay); thu hồi khi hoàn tiền (kể cả trước khi mint xong); sai chain/ví không được cấp quyền.

**Không chạy được / chưa kiểm chứng:**

- Chưa chạy trên Amoy và chưa gọi Pinata thật (chưa có ví, POL, JWT). Pinata chỉ test bằng `fetch` giả theo tài liệu chính thức; "finalized" trên Amoy dựa vào tài liệu Polygon, Hardhat chỉ mô phỏng bằng proxy.
- Tiền phí tối thiểu 25–30 gwei của Polygon: tài liệu đã tra không nêu, giữ mặc định 30 gwei, cần xác nhận khi chạy thật.
- `docker build` của `services/ticket` lỗi `prisma-generate` cả trên `main` (kiểm tra bằng worktree sạch): không do thay đổi này.
- `gen:api` cũng sinh lệch `finance.d.ts` trên main; đã hoàn tác, ngoài phạm vi.
- Không chạy `make verify`/Kafka compose.

## 6. Tự review

- [x] Concurrency/atomic: unique index một giao dịch đang bay; SKIP LOCKED; version + lease.
- [x] Idempotency: kiểm token trên chuỗi trước khi gửi; phát lại giao dịch đã ký; event trùng vô hại.
- [x] Outbox/Inbox: consumer vẫn qua Inbox; không phát event mới.
- [x] Bảo mật/PII: không log lỗi chứa URL RPC/khóa; metadata allowlist; khóa chỉ qua env.
- [x] Env + `.env.example` + schema.
- [x] Log/metric: `ticket_nft_sync_attempts_total`, log có `request_id`/`trace_id`.
- [x] Không `any`/`console.log`; `!` non-null chỉ cho biến đã được schema đảm bảo.

## 7. Tài liệu đã cập nhật

ADR-0037, `docs/sequence/nft-mint.md`, README ticket và nft-contracts, OpenAPI ticket, `.env.example`. Chưa cập nhật `STATUS.md` (tránh xung đột; PR chờ duyệt).

## 8. Thay đổi hợp đồng / thư viện mới

- Hợp đồng sự kiện: không đổi.
- **CONTRACT CHANGE (additive):** OpenAPI `GET /v1/public/tickets/{ticketId}` thêm `nft.explorer_url` và `provider=AMOY`.
- Thư viện: `ethers@6` (ticket, MIT, bảo trì tốt); `hardhat@2.28.6`, `@openzeppelin/contracts@5.6.1`, `@nomicfoundation/hardhat-ethers`, `hardhat-chai-matchers`, `chai@4` (chỉ package contract, dev). Không image Docker mới.

## 9. Việc cần người giao việc làm

| Việc                                                                  | Biến môi trường                                                               |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Tạo ví testnet mới chỉ dùng cho dự án                                 | `NFT_PRIVATE_KEY` (service), `NFT_DEPLOYER_PRIVATE_KEY` (deploy)              |
| Xin POL từ <https://faucet.polygon.technology/>                       | —                                                                             |
| RPC Amoy (công khai `https://polygon-amoy.drpc.org` hoặc khóa riêng)  | `NFT_RPC_URL`                                                                 |
| Deploy contract theo `packages/nft-contracts/README.md`, chép địa chỉ | `NFT_CONTRACT_ADDRESS`                                                        |
| Pinata JWT có quyền upload file                                       | `PINATA_JWT`                                                                  |
| Chuỗi ngẫu nhiên ≥ 32 ký tự (đổi giá trị thì địa chỉ giữ hộ mới khác) | `NFT_HOLDER_SECRET`                                                           |
| Bật                                                                   | `NFT_PROVIDER=AMOY`, `NFT_WORKER_ENABLED=true`, `TICKET_WORKERS_ENABLED=true` |

Rủi ro/việc theo sau: thông lượng một giao dịch mỗi vòng xác nhận; truyền biến NFT qua compose; xác nhận phí tối thiểu và `finalized` trên Amoy thật; khôi phục Docker build ticket.
