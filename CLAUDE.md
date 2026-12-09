@AGENTS.md

Mọi quy tắc làm việc nằm trong `AGENTS.md`. Danh sách việc: `docs/agent/TUAN_PLAN.md`. Trạng thái: `docs/agent/STATUS.md`.

## Phần AI

- Code services/ai: đọc docs/agent/AI_PLAN.md và docs/adr/0026-ai-approach.md trước khi làm (số 0011 đã dùng cho ADR khác; hai file do AI-00 tạo).
- Báo cáo đồ án phần AI nằm ở docs/report/ai/, chỉ subagent ai-report-writer được sửa thư mục này.
- Review task AI: dùng subagent ai-reviewer.

## Ngôn ngữ

- Luôn trả lời người dùng trong chat bằng TIẾNG VIỆT, kể cả khi tóm tắt, báo cáo, hỏi lại, và kết quả của subagent.
- Code, tên biến, commit message, tên nhánh: tiếng Anh. Tài liệu, PR, run report: tiếng Việt.
