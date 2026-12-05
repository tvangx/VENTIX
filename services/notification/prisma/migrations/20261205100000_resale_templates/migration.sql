-- Viết tay: mẫu thông báo cho sàn bán lại (ResaleCompleted trên resale.events).
-- Người bán được báo vé đã bán và giá; người mua được báo vé đã chuyển sang tài khoản.
INSERT INTO "templates" ("code", "channel", "title", "body", "link")
SELECT t.code, c.channel, t.title, t.body, t.link
FROM (VALUES
    ('resale-sold', 'Bán vé lại thành công', 'Vé bạn đăng bán đã có người mua với giá {{amount}}. Xem chi tiết ở Sàn bán lại.', '/resale'),
    ('resale-bought', 'Mua vé bán lại thành công', 'Vé đã chuyển sang tài khoản của bạn ({{amount}}). Mở "Vé của tôi" để lấy mã QR khi vào cổng.', '/tickets')
) AS t(code, title, body, link)
CROSS JOIN (VALUES ('EMAIL'), ('INAPP')) AS c(channel)
ON CONFLICT ("code", "channel") DO NOTHING;
