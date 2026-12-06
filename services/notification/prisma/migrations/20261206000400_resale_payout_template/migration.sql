-- S-501: báo cho người bán khi Admin đã chuyển tiền bán vé (email và trong ứng dụng).
INSERT INTO "templates" ("code", "channel", "title", "body", "link")
SELECT 'resale-payout-paid', c.channel, 'Tiền bán vé đã được chuyển',
       'Bạn đã nhận {{amount}} từ việc bán vé lại, đã trừ phí nền tảng. Kiểm tra tài khoản ngân hàng của bạn.', '/tickets'
FROM (VALUES ('EMAIL'), ('INAPP')) AS c(channel)
WHERE NOT EXISTS (SELECT 1 FROM "templates" WHERE "code" = 'resale-payout-paid' AND "channel" = c.channel);
