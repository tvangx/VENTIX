# ADR-0037: NFT vé trên Polygon Amoy ở mức cơ bản (giữ hộ, chỉ nền tảng được chuyển)

- **Trạng thái:** Đã chấp nhận (người giao việc xác nhận ngày 2026-12-13; mức áp dụng **cơ bản**: mint và link explorer).
- **Ngày:** 2026-12-13
- **Người quyết định:** người giao việc; Tuấn, Sơn, Vũ (review PR)

## Bối cảnh

S-502 mới có `MockMinter` (`tx_hash` NULL, không có contract, ví, IPFS). NFT là **giấy chứng nhận công khai**: database vẫn là nguồn sự thật, thanh toán bằng VND qua VNPay, check-in bằng QR/TOTP. Người giao việc chọn phạm vi nhỏ: chỉ mint khi phát vé và hiện link giao dịch.

## Quyết định

1. **Ví giữ hộ (custodial).** Người dùng không cài ví. Địa chỉ nắm token dẫn xuất từ `HMAC-SHA256(NFT_HOLDER_SECRET, user_id:ticket_id)`; **không có khóa riêng** cho địa chỉ này. Mỗi cặp (người, vé) một địa chỉ để không gom được các vé của một người.
2. **Chỉ nền tảng được chuyển.** Contract chặn mint/transfer/burn nếu người gọi không có `PLATFORM_ROLE`, kể cả khi người giữ token tự ký; quy tắc resale và escrow không lách được. Contract đã có sẵn `platformTransfer` và `revoke` (có test), nhưng **chưa nối vào luồng resale/hoàn tiền** (xem "Ngoài phạm vi").
3. **Nền tảng trả gas** bằng một ví vận hành, có trần phí `NFT_MAX_FEE_GWEI`.
4. **Không đưa PII, CCCD, QR, secret, mã vé lên chuỗi hay IPFS.** `tokenId = keccak256("ventix:ticket:<uuid>")`; metadata chỉ có tên chung và `event_id`.
5. **Chuỗi lỗi không ảnh hưởng vé và check-in.** Mint chạy bất đồng bộ trong `ticket-service` qua hàng đợi `nft_mints` sẵn có:
   - Idempotent: hỏi chuỗi trước, token đã tồn tại thì chỉ nhận lại (tìm hash qua sự kiện `Transfer`), không mint lần hai.
   - Hash giao dịch ghi vào DB ngay sau khi phát; lần thử lại còn thấy giao dịch đang chờ thì chờ, không phát thêm.
   - Chờ 1 xác nhận. RPC/IPFS lỗi, sai chain, ví chưa được cấp quyền, phí vượt trần → hoãn và **không tiêu** lượt thử. Revert của contract và Pinata từ chối (4xx) tiêu `attempts`, hết lượt thì `FAILED` như S-502.
6. `NFT_PROVIDER=MOCK` vẫn là mặc định; `AMOY` bật adapter thật.

## Ngoài phạm vi (cố ý, làm khi cần)

- Chuyển NFT khi bán lại thành công và thu hồi khi hoàn tiền/hủy sự kiện: on-chain chỉ phản ánh người nhận lúc phát vé. DB vẫn đúng; trang tra cứu hiển thị trạng thái vé từ DB, không từ chuỗi.
- Chờ block `finalized`, xử lý reorg, thay phí giao dịch kẹt, nhiều replica cùng gửi (xung đột nonce chỉ gây hoãn và thử lại).
- Hướng mở rộng đã cân nhắc: bảng hội tụ trạng thái (`nft_sync`) cùng sổ giao dịch đã ký để chuyển/thu hồi idempotent; có trong lịch sử commit `d2461b2` của nhánh này.

## Thay đổi hợp đồng và DB

- Sự kiện Kafka: **không đổi**.
- **CONTRACT CHANGE (additive)** OpenAPI `GET /v1/public/tickets/{ticketId}`: thêm `nft.explorer_url` (nullable); `nft.provider` thêm giá trị `AMOY`.
- DB `ticket_db` (migration mới, không sửa migration cũ): thêm `chain_id`, `contract_address`, `holder_address` vào `nft_mints`, nới CHECK cho `provider='AMOY'`.
- Package mới `packages/nft-contracts` (Hardhat 2.28.6 + OpenZeppelin 5; Hardhat 2.30/3 cần Node 22+ nên không dùng).

## Hệ quả và rủi ro còn lại

- Lộ `NFT_PRIVATE_KEY` cho phép mint tùy ý và (về sau) chuyển/thu hồi; admin contract thu hồi được role. Vé off-chain không bị ảnh hưởng.
- NFT trên chuỗi có thể lệch DB sau resale/hoàn tiền; không được dùng làm bằng chứng quyền sở hữu hiện tại.
- Dữ liệu trên chuỗi và IPFS công khai, không xóa được; ai cũng thấy số lượng và thời điểm phát hành theo sự kiện.
- Vé đã mint bằng MOCK không được mint lại lên Amoy.
- Thông lượng khoảng một giao dịch mỗi vòng xác nhận: đủ cho testnet.
