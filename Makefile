PYTHON=.venv/bin/python
RUFF=.venv/bin/ruff
BLACK=.venv/bin/black
PYTEST=PYTHONPATH=. .venv/bin/pytest

DEV_COMPOSE=docker compose -f docker-compose.yml
PROD_COMPOSE=docker compose \
	--env-file .env \
	-f infra/compose/docker-compose.prod.yml \
	-f infra/compose/docker-compose.monitoring.yml

MESSAGE ?= migration

# ==========================
# Development
# ==========================

start:
	./infra/scripts/start-dev.sh

stop:
	$(DEV_COMPOSE) stop

restart:
	$(MAKE) stop
	$(MAKE) start

status:
	$(DEV_COMPOSE) ps

logs:
	$(DEV_COMPOSE) logs -f

backend-logs:
	$(DEV_COMPOSE) logs -f backend

postgres-logs:
	$(DEV_COMPOSE) logs -f postgres

nginx-logs:
	$(PROD_COMPOSE) logs -f nginx

# ==========================
# Monitoring
# ==========================

health:
	curl -fsS http://127.0.0.1:8000/health/ready

metrics:
	curl -fsS http://127.0.0.1:8000/metrics | head -30

grafana:
	open http://localhost:3000

prometheus:
	open http://localhost:9090

# ==========================
# Quality
# ==========================

lint:
	$(RUFF) check .

format:
	$(RUFF) format .
	$(BLACK) .

test:
	$(PYTEST)

check:
	$(RUFF) check .
	$(RUFF) format --check .
	$(BLACK) --check .
	$(PYTEST)

# ==========================
# Database (Alembic)
# ==========================

migration:
	alembic revision --autogenerate -m "$(MESSAGE)"

migrate:
	alembic upgrade head

downgrade:
	alembic downgrade -1

history:
	alembic history

current:
	alembic current
