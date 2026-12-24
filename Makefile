# Git Bash (MINGW) trên Windows: tắt tự đổi đường dẫn khi gọi docker exec
export MSYS_NO_PATHCONV=1

COMPOSE_INFRA = docker compose --env-file .env -f infra/compose/docker-compose.yml
COMPOSE = $(COMPOSE_INFRA) -f infra/compose/docker-compose.dev-apps.yml
OBS_ENV ?= /etc/ticketing/.env.obs
OBS_PROJECT ?= ticketing-prod

.PHONY: help env up up-infra seed seed-ai seed-real seed-roles seed-demo seed-demo-gates down reset ps logs tools verify psql redis-cli kong-reload kong-loadtest kong-routes verify-resale

help: ## Liệt kê lệnh
	@grep -E '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN{FS=":.*?## "}{printf "  %-14s %s\n",$$1,$$2}'

env: ## Tạo .env từ .env.example nếu chưa có
	@test -f .env || (cp .env.example .env && echo "đã tạo .env")

up: env ## Bật toàn bộ hạ tầng + 10 service + 2 frontend app
	$(COMPOSE) up -d --build
	@echo "Chờ vài chục giây rồi chạy: make verify"

up-infra: env ## Chỉ bật hạ tầng (Postgres, Redis, Kafka, MinIO, Mailpit, Kong)
	$(COMPOSE_INFRA) up -d
	@echo "Chờ vài chục giây rồi chạy: make verify"

seed: env ## Seed dữ liệu mẫu (identity roles, admin nếu có ADMIN_EMAIL/ADMIN_PASSWORD, sự kiện mẫu kể cả sân bóng 3D, 62 địa điểm thật, merch mẫu kèm ảnh, kho tri thức AI); không cần mạng
	$(COMPOSE) exec identity pnpm --filter @ticketing/identity seed
	$(COMPOSE) exec identity sh -ec 'if [ -n "$$ADMIN_EMAIL" ] && [ -n "$$ADMIN_PASSWORD" ]; then node services/identity/dist/tools/seed-admin.js; else echo "Bỏ qua seed:admin (chưa đặt ADMIN_EMAIL / ADMIN_PASSWORD trong .env)"; fi'
	$(COMPOSE) exec event node services/event/dist/tools/seed.js
	$(COMPOSE) exec booking node services/booking/dist/tools/seed-stadium-sales-cli.js
	$(COMPOSE) exec event node services/event/dist/tools/import-venues-cli.js --apply
	$(COMPOSE) exec merch node services/merch/dist/tools/import-sample-merch-cli.js --apply
	$(COMPOSE) exec merch node services/merch/dist/tools/import-sample-images-cli.js --apply
	$(COMPOSE) exec ai node services/ai/dist/tools/seed-kb.js

seed-ai: env ## Nạp/cập nhật kho tri thức AI (KB) vào ai_db (thêm ARGS=--reindex khi đổi từ mock sang gemini)
	$(COMPOSE) exec ai node services/ai/dist/tools/seed-kb.js $(ARGS)

seed-roles: env ## Seed tài khoản BUYER/ORGANIZER (đã duyệt, chờ duyệt)/STAFF, cổng, vé; chỉ dev (docs/manual-test-by-role.md)
	@node scripts/seed-roles.mjs

seed-demo: env ## XÓA dữ liệu nghiệp vụ (giữ KB/chat AI) rồi seed bộ demo đầy đủ: ~930 tài khoản, 38 sự kiện, ~3.900 đơn thành công, vé, resale, tài chính (chỉ dev; cần mạng ra Unsplash)
	@node scripts/seed-demo/index.mjs --yes

seed-demo-gates: env ## Sau seed-demo: thêm cổng/phân công còn thiếu và tự gán cổng cho vé mua mới; không xóa gì (chỉ dev)
	@node scripts/seed-demo/fix-gates.mjs

seed-real: env ## Nạp 62 địa điểm thật + sự kiện mẫu + ảnh banner + merch mẫu (T-209; cần mạng ra Wikimedia cho ảnh)
	$(COMPOSE) exec event node services/event/dist/tools/setup-storage-cli.js
	$(COMPOSE) exec event node services/event/dist/tools/import-venues-cli.js --apply
	$(COMPOSE) exec event node services/event/dist/tools/import-banners-cli.js --apply
	$(COMPOSE) exec merch node services/merch/dist/tools/import-sample-merch-cli.js --apply
	$(COMPOSE) exec merch node services/merch/dist/tools/import-sample-images-cli.js --apply

down: ## Tắt hạ tầng (giữ dữ liệu)
	$(COMPOSE) down

reset: ## XÓA SẠCH dữ liệu và dựng lại từ đầu
	$(COMPOSE) down -v
	$(MAKE) up

ps: ## Trạng thái container
	$(COMPOSE) ps -a

logs: ## Xem log, ví dụ: make logs s=kafka
	$(COMPOSE) logs -f --tail=100 $(s)

tools: env ## Bật thêm Kafka UI (8089) và Adminer (8088)
	$(COMPOSE) --profile tools up -d

verify: ## Kiểm tra toàn bộ hạ tầng đã sẵn sàng
	@bash scripts/verify-infra.sh

verify-resale: ## Kiểm tra luồng resale (mua, escrow, chuyển quyền, hoàn tiền) trên compose thật; cần make up-infra + pnpm build
	@bash scripts/verify-resale-flow.sh

psql: ## Vào psql của 1 service, ví dụ: make psql s=booking (s=ai dùng container postgres-ai)
	$(COMPOSE) exec -e PGPASSWORD=$${DB_PASSWORD_$(shell echo $(s) | tr a-z A-Z):-$(s)_dev} $(if $(filter ai,$(s)),postgres-ai,postgres) psql -U $(s)_user -d $(s)_db

redis-cli: ## Vào redis-cli
	$(COMPOSE) exec redis redis-cli

kong-reload: ## Nạp lại kong.yml (DB-less)
	$(COMPOSE) restart kong

kong-loadtest: ## Nạp hạn mức nới cho load test LOCAL; khôi phục bằng make kong-reload
	@curl --fail-with-body --silent --show-error --max-time 30 --request POST http://localhost:8001/config --form config=@infra/kong/kong.loadtest.yml > /dev/null

kong-routes: ## Xem route Kong đang nạp
	@curl -s localhost:8001/routes | head -c 2000; echo

.PHONY: obs-check obs-up obs-down
obs-check: ## Kiểm tra cấu hình observability, không đổi ứng dụng
	@bash infra/obs/obs.sh check "$(OBS_ENV)" "$(OBS_PROJECT)"

obs-up: ## Bật riêng Prometheus/Grafana
	@bash infra/obs/obs.sh start "$(OBS_ENV)" "$(OBS_PROJECT)"

obs-down: ## Dừng riêng Prometheus/Grafana, giữ volume và ứng dụng
	@bash infra/obs/obs.sh stop "$(OBS_ENV)" "$(OBS_PROJECT)"
