# GEMINI.md

Quy tắc làm việc cho mọi agent nằm trong **`AGENTS.md`** ở thư mục gốc. Đọc và tuân thủ file đó trước khi làm bất kỳ việc gì.
Quy ước chi tiết (code, DB, Kafka, Redis, test): `docs/agent/CONVENTIONS.md`. Danh sách việc: `docs/agent/TUAN_PLAN.md`. Trạng thái: `docs/agent/STATUS.md`.

## Hỗ trợ push nhánh & mở PR cho phần AI (từ Claude)

- Khi người dùng yêu cầu đẩy nhánh hoặc mở PR cho các tính năng/task AI (`AI-xx`) được xây dựng bằng Claude Code (nơi `.claude/settings.json` chặn `git push`), hãy kích hoạt và làm đúng quy trình trong skill `ai-push-pr` (`.agents/skills/ai-push-pr/SKILL.md`).
- Các PR tạo qua luồng này tuân thủ quy ước đặt tên nhánh, commit, template PR tiếng Việt của `AGENTS.md` / `CONVENTIONS.md`, nhưng **miễn yêu cầu review**: không gắn `--reviewer`, không thêm mục chặn "Cần 2 người đọc".
- Giữ nguyên các giới hạn an toàn: không push vào `main`, không force push khi chưa được đồng ý, không tự merge, không đọc hoặc commit `.env` / `.env.prod`.
