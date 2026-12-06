-- S-501: báo cho người bán khi Admin tạm giữ payout (không nêu lý do nội bộ).
INSERT INTO "templates" ("code", "channel", "title", "body", "link")
SELECT 'resale-payout-held', c.channel, 'Khoản tiền bán vé đang được tạm giữ',
       'Khoản {{amount}} từ việc bán vé lại của bạn đang được tạm giữ để kiểm tra. Nếu cần hỗ trợ, vui lòng liên hệ bộ phận hỗ trợ.', '/tickets'
FROM (VALUES ('EMAIL'), ('INAPP')) AS c(channel)
WHERE NOT EXISTS (SELECT 1 FROM "templates" WHERE "code" = 'resale-payout-held' AND "channel" = c.channel);
