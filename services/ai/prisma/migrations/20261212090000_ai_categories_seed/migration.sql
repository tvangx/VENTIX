-- AI-03: seed 8 thể loại (AI_PLAN §1 "khoảng 8 thể loại ánh xạ từ Wikidata P136").
-- Đây là nguồn sự thật duy nhất của danh mục: code suy luận đọc keywords/wikidata_ids từ bảng này.
-- QID chọn theo phân bố P136 thật trong services/ai/data/artists.json (Wikidata, CC0, lấy 2026-12-10).
-- Từ khóa viết thường, dạng NFC; so khớp theo âm tiết (src/modules/recommend/category.ts).
-- ON CONFLICT DO NOTHING: chạy lại an toàn, không ghi đè chỉnh sửa tay của admin.

INSERT INTO "categories" ("id", "slug", "name", "wikidata_ids", "keywords") VALUES
  ('a1000000-0000-4000-8000-000000000001', 'pop', 'Pop / V-pop',
   ARRAY['Q37073', 'Q5398894', 'Q10801097', 'Q211756', 'Q182659'],
   ARRAY['nhạc pop', 'pop', 'v-pop', 'vpop', 'nhạc trẻ', 'ballad', 'dance-pop']),
  ('a1000000-0000-4000-8000-000000000002', 'rnb-hiphop', 'R&B / Hip hop',
   ARRAY['Q45981', 'Q850412', 'Q11401', 'Q131272', 'Q6010'],
   ARRAY['rhythm and blues', 'r&b', 'rnb', 'r&b đương đại', 'hip hop', 'nhạc hip hop', 'rap', 'soul']),
  ('a1000000-0000-4000-8000-000000000003', 'edm', 'Nhạc điện tử / EDM',
   ARRAY['Q851213', 'Q9778', 'Q1435509'],
   ARRAY['edm', 'nhạc dance điện tử', 'nhạc điện tử', 'electronic', 'folktronica']),
  ('a1000000-0000-4000-8000-000000000004', 'rock', 'Rock',
   ARRAY['Q11399', 'Q484641'],
   ARRAY['rock', 'nhạc rock', 'pop rock', 'metal']),
  ('a1000000-0000-4000-8000-000000000005', 'bolero-tru-tinh', 'Bolero / Trữ tình',
   ARRAY['Q1499262', 'Q115218587', 'Q10801096', 'Q10831132', 'Q10801090'],
   ARRAY['bolero', 'nhạc vàng', 'trữ tình', 'nhạc trữ tình', 'tiền chiến', 'nhạc tiền chiến', 'tình khúc', 'nhạc hải ngoại']),
  ('a1000000-0000-4000-8000-000000000006', 'nhac-cach-mang', 'Nhạc đỏ / Cách mạng',
   ARRAY['Q7023411', 'Q265147'],
   ARRAY['nhạc đỏ', 'nhạc cách mạng', 'cách mạng']),
  ('a1000000-0000-4000-8000-000000000007', 'dan-gian-truyen-thong', 'Dân gian / Truyền thống',
   ARRAY['Q235858', 'Q10757361', 'Q5202988', 'Q43343', 'Q83440'],
   ARRAY['dân ca', 'dân ca việt nam', 'cải lương', 'dân gian', 'quan họ', 'ca trù', 'nhạc dân tộc', 'nhạc đồng quê']),
  ('a1000000-0000-4000-8000-000000000008', 'co-dien-jazz', 'Cổ điển / Jazz',
   ARRAY['Q9730', 'Q1344', 'Q189201', 'Q8341', 'Q9759'],
   ARRAY['nhạc cổ điển', 'cổ điển', 'opera', 'nhạc thính phòng', 'thính phòng', 'giao hưởng', 'jazz', 'blues'])
ON CONFLICT ("slug") DO NOTHING;
