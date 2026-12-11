-- ADR-0030: mẫu thông báo cho Ban tổ chức về payout/clawback và nhắc người bán đăng ký tài khoản nhận tiền.
-- Không chứa số tài khoản, tên chủ tài khoản hay lý do nội bộ của Admin.
INSERT INTO "templates" ("code", "channel", "title", "body", "link")
SELECT t.code, c.channel, t.title, t.body, t.link
FROM (VALUES
  ('organizer-payout-approved', 'Payout đã được duyệt',
   'Khoản thanh toán {{amount}} cho {{event}} đã được duyệt và đang chờ chuyển khoản.', '/organizer/payouts'),
  ('organizer-payout-held', 'Payout đang được tạm giữ',
   'Khoản thanh toán {{amount}} cho {{event}} đang được tạm giữ để kiểm tra. Nếu cần hỗ trợ, vui lòng liên hệ bộ phận hỗ trợ.', '/organizer/payouts'),
  ('organizer-payout-hold-released', 'Payout đã hết tạm giữ',
   'Khoản thanh toán {{amount}} cho {{event}} đã hết tạm giữ và đang được xử lý tiếp.', '/organizer/payouts'),
  ('organizer-payout-rejected', 'Payout bị từ chối',
   'Khoản thanh toán {{amount}} cho {{event}} chưa được chấp thuận. Bạn có thể lập đề nghị mới hoặc liên hệ bộ phận hỗ trợ.', '/organizer/payouts'),
  ('organizer-payout-cancelled', 'Payout đã bị hủy',
   'Khoản thanh toán {{amount}} cho {{event}} đã bị hủy. Doanh thu liên quan được trả về để lập đề nghị mới.', '/organizer/payouts'),
  ('organizer-payout-paid', 'Payout đã được chuyển khoản',
   'Khoản thanh toán {{amount}} cho {{event}} đã được chuyển vào tài khoản ngân hàng của bạn.', '/organizer/payouts'),
  ('organizer-clawback-created', 'Phát sinh khoản thu hồi sau hoàn tiền',
   'Một đơn của {{event}} đã được hoàn tiền sau khi payout được chuyển, nên phát sinh khoản thu hồi {{amount}}. Khoản này sẽ được cấn trừ vào payout sau hoặc thu riêng.', '/organizer/payouts'),
  ('resale-payout-account-required', 'Vui lòng đăng ký tài khoản nhận tiền',
   'Bạn có khoản {{amount}} từ việc bán vé lại đang chờ chuyển. Hãy đăng ký tài khoản ngân hàng nhận tiền để chúng tôi xử lý.', '/tickets')
) AS t(code, title, body, link)
CROSS JOIN (VALUES ('EMAIL'), ('INAPP')) AS c(channel)
WHERE NOT EXISTS (SELECT 1 FROM "templates" WHERE "code" = t.code AND "channel" = c.channel);
