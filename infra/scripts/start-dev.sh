#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/../.."

docker compose -f docker-compose.yml up -d --build --wait --wait-timeout 60
docker compose -f docker-compose.yml ps
curl -fsS http://127.0.0.1:8000/health/ready
printf '\nFrontend: http://127.0.0.1:5174/ (cd e2ee-frontend && npm ci && npm run dev)\n'
printf 'Mailpit:  http://127.0.0.1:8026/\n'
