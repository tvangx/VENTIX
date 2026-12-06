-- S-501: báo cho người bán khi Admin từ chối payout (không nêu lý do nội bộ, hướng dẫn liên hệ hỗ trợ).
INSERT INTO "templates" ("code", "channel", "title", "body", "link")
SELECT 'resale-payout-rejected', c.channel, 'Khoản tiền bán vé chưa thể chuyển',
       'Khoản {{amount}} từ việc bán vé lại chưa thể chuyển cho bạn. Vui lòng liên hệ bộ phận hỗ trợ để được xử lý.', '/tickets'
FROM (VALUES ('EMAIL'), ('INAPP')) AS c(channel)
WHERE NOT EXISTS (SELECT 1 FROM "templates" WHERE "code" = 'resale-payout-rejected' AND "channel" = c.channel);
