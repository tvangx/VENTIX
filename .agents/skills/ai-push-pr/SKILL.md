---
name: ai-push-pr
description: >-
  Push nhánh Git và mở Pull Request theo đúng quy ước repo cho các tính năng AI
  (AI-xx) được phát triển bằng Claude Code, không gắn reviewer và miễn yêu cầu
  review. Dùng khi người dùng yêu cầu push nhánh, đẩy code, hoặc mở PR cho nhánh AI.
---

# Push nhánh & mở PR cho phần AI (không cần review)

Skill này hỗ trợ Tuấn đẩy nhánh và tạo PR cho các task AI (`AI-xx`) được xây dựng cục bộ bằng Claude Code (vì `.claude/settings.json` chặn `git push`), tuân thủ `AGENTS.md`, `docs/agent/CONVENTIONS.md`, `docs/agent/AI_PLAN.md` và `.github/PULL_REQUEST_TEMPLATE.md`, đồng thời **không gắn reviewer / miễn yêu cầu review**.

## Nguyên tắc bắt buộc

- **Không bao giờ push vào `main`.**
- **Không dùng `git push --force` / `--force-with-lease`** khi chưa được người dùng đồng ý rõ ràng.
- **Không đọc, không commit, không đẩy bí mật** (`.env`, `.env.prod`, `GEMINI_API_KEY`, khóa riêng, token).
- **Không tự ý sửa code nghiệp vụ** và **không tự merge PR** (trừ khi người dùng ra lệnh rõ).
- **Không yêu cầu người review:** tuyệt đối không truyền cờ `--reviewer` cho `gh pr create`, không tag reviewer, không thêm cảnh báo chặn "Cần 2 người đọc".
- **Tách quyền sandbox (Windows/Antigravity):** các lệnh kiểm tra Git cục bộ (`git status`, `git log`, `git diff`) chạy trong sandbox; chỉ các lệnh cần mạng/GitHub CLI (`git push`, `gh pr list`, `gh pr create`) mới chạy với `BypassSandbox: true`.

## Quy trình từng bước

### Bước 1 — Xác định nhánh và task ID

1. Kiểm tra nhánh hiện tại, danh sách worktree (Claude Code có thể làm trong worktree riêng như `D:/VENTIX-ai01`) và các nhánh cục bộ:
   ```powershell
   git status -sb
   git worktree list
   git branch --list "*ai*" -vv
   ```
   - Lưu ý: nếu nhánh đang gắn với worktree ngoài thư mục repo chính, kiểm tra trạng thái trong worktree bằng `git -C <worktree-path> status -sb` (với `BypassSandbox: true` vì nằm ngoài workspace).
2. Nếu người dùng nêu rõ tên nhánh hoặc task ID (ví dụ `AI-01` → `feat/ai-t01-service-foundation`), dùng nhánh đó.
3. Nếu đang đứng ở `main` và người dùng chưa nêu nhánh cụ thể: liệt kê các nhánh AI có commit chưa push (`git log --branches --not --remotes --oneline`) rồi **hỏi người dùng xác nhận nhánh cần push** trước khi tiếp tục.
4. Kiểm tra tên nhánh theo quy ước: `<type>/<scope>-<id>-<mô-tả-ngắn>` (chữ thường, gạch ngang, tiếng Anh; `type` ∈ `feat|fix|chore|docs|test|ci`). Nếu sai quy ước, báo ngắn gọn và hỏi xem có đổi tên nhánh trước khi push không.

### Bước 2 — Kiểm tra trước khi push (Pre-flight)

Chạy kiểm tra đối chiếu với `origin/main` (hoặc `main` nếu chưa fetch):

```powershell
git log main..<branch> --oneline
git diff --name-status main...<branch>
```

Kiểm tra các điều kiện sau:

1. **Working tree:** nếu đang ở trên `<branch>` và có thay đổi chưa commit (`M` hoặc `??`), dừng và hỏi người dùng có muốn commit trước hay giữ nguyên chỉ push các commit đã có. Không tự ý `git add -A`.
2. **Kiểm tra bí mật:** xác nhận danh sách file trong diff không chứa `.env`, `.env.prod`, `*.pem`, `*.key`, file credential. Nếu phát hiện file nhạy cảm đã bị commit → **DỪNG ngay** và báo người dùng.
3. **Commit convention:** kiểm tra commit message theo Conventional Commits (`<type>(<scope>): <subject>`, tiếng Anh, scope hợp lệ trong `commitlint.config.cjs`, ví dụ `ai`, `infra`, `common`, `web`, `docs`). Nếu có commit lệch chuẩn, báo cho người dùng biết trước khi đẩy.
4. **Run report & STATUS:** kiểm tra xem `docs/agent/runs/<ID>.md` có tồn tại trên nhánh không (để gắn link vào PR) và `docs/agent/STATUS.md` đã đổi sang `In review` chưa. Nếu thiếu, chỉ ghi chú trong báo cáo cuối — không tự chặn việc mở PR nếu người dùng muốn đẩy ngay.

### Bước 3 — Push nhánh lên `origin`

Đẩy nhánh bằng lệnh riêng (với `BypassSandbox: true`):

```powershell
git push -u origin <branch>
```

Nếu `git push` báo non-fast-forward / bị từ chối: **dừng và báo nguyên nhân**, không tự động force push.

### Bước 4 — Kiểm tra PR sẵn có & Mở Pull Request

1. Kiểm tra xem nhánh đã có PR mở chưa (chạy với `BypassSandbox: true`):
   ```powershell
   gh pr list --head <branch> --state open --json number,url,title
   ```
   - Nếu đã có PR mở → không tạo trùng; trả về link PR hiện có (chỉ cập nhật mô tả bằng `gh pr edit` nếu người dùng yêu cầu).
2. Nếu chưa có PR, chuẩn bị tiêu đề và mô tả:
   - **Tiêu đề PR:** `<ID> <type>(<scope>): <mô tả ngắn tiếng Anh>`
     - Ví dụ: `AI-01 feat(ai): add service foundation and postgres-ai`
     - Nếu không gắn task ID cụ thể: `<type>(<scope>): <mô tả ngắn tiếng Anh>`
   - **Mô tả PR (tiếng Việt, theo `.github/PULL_REQUEST_TEMPLATE.md` và `AGENTS.md` mục 7):**
     - Nếu diff chạm `packages/event-contracts/` hoặc đổi hợp đồng OpenAPI đã bàn giao → thêm dòng **`CONTRACT CHANGE`** ở dòng đầu tiên.
     - Dùng mẫu sau (điền nội dung thực tế từ `git log`, `git diff`, và `docs/agent/runs/<ID>.md` nếu có; không bịa kết quả test):

     ```markdown
     Liên quan: AI-xx

     ## Thay đổi gì và vì sao

     - <tóm tắt ngắn gọn các thay đổi chính>
     - Run report: `docs/agent/runs/AI-xx.md` (nếu có)
     - Giả định: không | <liệt kê>
     - Thư viện mới: không | <liệt kê>

     ## Cách kiểm tra

     - <các lệnh kiểm chứng đã chạy trong run report hoặc lệnh chạy local>

     ## Ảnh chụp (nếu là UI)

     - Không áp dụng (hoặc đính kèm nếu chạm `apps/web`)

     ## Rủi ro / việc theo sau

     - <nêu ngắn gọn rủi ro / bước tiếp theo>

     - [ ] CI xanh
     - [x] Test đã thêm
     - [ ] OpenAPI / event contract đã cập nhật (nếu có đổi)
     - [x] Review: miễn yêu cầu reviewer (AI workflow — Tuấn tự duyệt)
     ```
3. Ghi mô tả PR ra file tạm trong thư mục scratch (ví dụ `pr-body.md` trong scratch directory của conversation) để tránh lỗi escape tiếng Việt trên PowerShell, rồi mở PR (chạy với `BypassSandbox: true`, **không truyền `--reviewer`**):
   ```powershell
   gh pr create --base main --head <branch> --title "<PR title>" --body-file "<đường-dẫn-file-tạm>"
   ```
   - **Fallback khi `gh` lỗi TLS proxy trên Windows** (`x509: certificate signed by unknown authority` do Go trên Windows không đọc `SSL_CERT_FILE`): dùng script kèm theo của skill (tự lấy token qua `gh auth token`, đi qua `https_proxy` + xác thực TLS đầy đủ theo `SSL_CERT_FILE`, kiểm tra PR trùng, không gắn reviewer):
     ```powershell
     python .agents/skills/ai-push-pr/scripts/open_pr.py tvangx/VENTIX main <branch> "<PR title>" "<đường-dẫn-file-tạm>"
     ```

### Bước 5 — Báo cáo kết quả

Trả lời ngắn gọn gồm:

- Nhánh đã push (`<branch>` → `origin/<branch>`) và số commit mới.
- Link PR vừa tạo (hoặc PR đã tồn tại).
- Ghi chú nhanh (nếu có): trạng thái run report, `STATUS.md`, hoặc lưu ý nếu nhánh chạm file thuộc `CODEOWNERS` khác `@tvangx` (ví dụ `apps/web`, `docs/adr/`).
