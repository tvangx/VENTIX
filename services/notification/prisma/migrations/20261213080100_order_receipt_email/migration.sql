-- Email "Thanh toán thành công" kèm biên nhận: các món, tiền vé, tiền merch, tổng tiền. {{receipt}} được
-- ghép lúc gửi (src/messaging/receipt.ts). Thông báo trên web giữ câu ngắn.
UPDATE "templates"
SET "body" = E'Cảm ơn bạn đã mua hàng tại VENTIX. Bạn đã thanh toán {{total}}.\nMã đơn: {{order_id}}\n\n{{receipt}}'
WHERE "code" = 'order-confirmed' AND "channel" = 'EMAIL';
