---
description: Push nhánh hiện tại và mở PR. KHÔNG merge. Chỉ dùng khi người dùng gõ /push-pr.
---

# /push-pr

KHÔNG sửa bất kỳ file nào. KHÔNG đổi nhánh. KHÔNG merge. Trả lời bằng tiếng Việt.

1. Kiểm tra (dừng và báo nếu sai bất kỳ điều nào):
   - Nhánh hiện tại KHÔNG phải main.
   - `git status` sạch (không có thay đổi chưa commit).
   - Có run report `docs/agent/runs/<ID>.md` của task (ID lấy từ tên nhánh, ví dụ ai-t02 → AI-02).
   - Không có file `.env`, khóa hay file bí mật trong `git diff main --name-only`.
2. Hỏi người dùng: "Đã qua review (ai-reviewer không còn mục chặn) và đã tự chạy test chưa?" Chỉ tiếp tục khi người dùng trả lời "rồi".
3. `git push -u origin <nhánh hiện tại>`
4. Tạo PR: `gh pr create --base main --title "<ID> <tóm tắt từ run report>" --body-file <file tạm>` với nội dung theo .github/PULL_REQUEST_TEMPLATE.md, có link tới run report và mục "Cần 2 người đọc" nếu run report ghi.
5. Báo link PR rồi DỪNG. KHÔNG chạy `gh pr merge`, KHÔNG bật auto-merge.
