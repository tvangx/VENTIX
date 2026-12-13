# ADR-0037: NFT vé thật trên Polygon Amoy (giữ hộ, chỉ nền tảng được chuyển)

- **Trạng thái:** Đề xuất. Người giao việc yêu cầu cài đặt ngày 2026-12-13 trước khi duyệt riêng từng mục; duyệt cùng PR.
- **Ngày:** 2026-12-13
- **Người quyết định:** người giao việc; Tuấn, Sơn, Vũ (review PR)

## Bối cảnh

S-502 mới có `MockMinter` (`tx_hash` NULL, không có contract, ví, IPFS) và chỉ xử lý mint. NFT là **giấy chứng nhận công khai**: database vẫn là nguồn sự thật, thanh toán bằng VND qua VNPay, check-in bằng QR/TOTP.

## Quyết định

1. **Ví giữ hộ (custodial).** Người dùng không cài ví. Địa chỉ nắm token được dẫn xuất từ `HMAC-SHA256(NFT_HOLDER_SECRET, user_id:ticket_id)`. **Không tồn tại khóa riêng** cho địa chỉ này, nên không có khóa người dùng để lộ. Mỗi cặp (người, vé) một địa chỉ để không gom được các vé của cùng một người.
2. **Chỉ nền tảng được chuyển.** Contract chặn mọi mint/transfer/burn nếu người gọi không có `PLATFORM_ROLE`, kể cả khi người giữ token tự ký. Quy tắc resale và escrow không lách được.
3. **Nền tảng trả gas** bằng một ví vận hành. Có trần phí `NFT_MAX_FEE_GWEI`.
4. **Không đưa PII, CCCD, QR, secret, mã vé lên chuỗi hay IPFS.** `tokenId = keccak256("ventix:ticket:<uuid>")`; metadata chỉ có tên chung và `event_id`.
5. **Chuỗi lỗi không ảnh hưởng vé và check-in.** Việc on-chain chạy bất đồng bộ trong `ticket-service`:
   - Hàng đợi hội tụ trạng thái: worker so trạng thái vé trong DB (chủ sở hữu, đã thu hồi chưa) với chuỗi và gửi một giao dịch còn thiếu. Event trùng hoặc đến muộn chỉ đánh dấu "cần đồng bộ" nên vô hại.
   - Ghi giao dịch đã ký (hash, nonce, raw) vào DB **trước** khi phát; thử lại thì phát lại đúng giao dịch đó.
   - Mỗi ví chỉ có một giao dịch đang bay (unique index), tránh đụng nonce giữa các replica.
   - Chỉ coi là xong khi trạng thái đọc được ở block `finalized`; receipt biến mất (reorg) thì phát lại.
   - Lỗi mạng/RPC/IPFS và "đang chờ" không tiêu ngân sách `attempts`; revert thì tiêu.
6. **Thu hồi bằng cờ `revoked`, không burn:** chứng nhận vẫn tra được và hiện đã vô hiệu; token đã thu hồi không chuyển được nữa. Hủy sự kiện đi qua luồng hoàn tiền sẵn có (`TicketRevoked`). Check-in và đóng băng không ghi lên chuỗi.
7. `NFT_PROVIDER=MOCK` vẫn là mặc định; `AMOY` bật adapter thật.

## Thay đổi hợp đồng và DB

- Sự kiện Kafka: **không đổi**. Dùng `TicketIssued`, `TicketTransferred`, `TicketRevoked` sẵn có.
- **CONTRACT CHANGE (additive)** OpenAPI `GET /v1/public/tickets/{ticketId}`: thêm `nft.explorer_url` (nullable); `nft.provider` thêm giá trị `AMOY`.
- DB `ticket_db` (migration mới, không sửa migration cũ): thêm cột vào `nft_mints`, nới CHECK theo provider; thêm bảng `nft_sync`, `nft_chain_txs`.
- Package mới `packages/nft-contracts` (Hardhat 2 + OpenZeppelin 5). Hardhat 3 cần Node 22+, repo dùng Node 20 nên không dùng.

## Phương án đã cân nhắc

- Ví HD/khóa riêng cho từng người: thêm khóa phải bảo vệ mà không có lợi vì người dùng không được tự chuyển.
- Một ví kho nắm mọi token: resale không để lại dấu chuyển nhượng.
- Bảng hàng đợi theo từng thao tác: phải xử lý thứ tự mint/transfer/revoke; hội tụ trạng thái đơn giản hơn. Đổi lại, nhiều lần chuyển liên tiếp trước khi đồng bộ chỉ ghi một giao dịch lên chuỗi.

## Hệ quả và rủi ro còn lại

- Thông lượng khoảng một giao dịch cho mỗi vòng xác nhận (vài giây): đủ cho testnet, không đủ cho phát hành hàng loạt; tăng bằng quản lý nonce song song hoặc mint theo lô sau.
- Lộ `NFT_PRIVATE_KEY` cho phép chuyển/thu hồi mọi token; admin contract thu hồi role được. Vé off-chain không bị ảnh hưởng.
- Đổi `NFT_HOLDER_SECRET` chỉ làm địa chỉ mới khác địa chỉ cũ; chuyển nhượng vẫn chạy vì contract không cần địa chỉ cũ.
- Dữ liệu trên chuỗi và IPFS công khai, không xóa được. Vé đã mint bằng MOCK không được mint lại lên Amoy.
- Người quan sát thấy số lượng và thời điểm phát hành theo sự kiện.
