-- S-501: báo cho người bán khi Admin tiếp tục payout đang tạm giữ.
INSERT INTO "templates" ("code", "channel", "title", "body", "link")
SELECT 'resale-payout-resumed', c.channel, 'Khoản tiền bán vé đã hết tạm giữ',
       'Khoản {{amount}} từ việc bán vé lại của bạn đã hết tạm giữ và đang được xử lý tiếp. Nếu cần hỗ trợ, vui lòng liên hệ bộ phận hỗ trợ.', '/tickets'
FROM (VALUES ('EMAIL'), ('INAPP')) AS c(channel)
WHERE NOT EXISTS (SELECT 1 FROM "templates" WHERE "code" = 'resale-payout-resumed' AND "channel" = c.channel);
