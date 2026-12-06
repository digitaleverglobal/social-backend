#!/usr/bin/env bash
# backend/deploy/deploy.sh — run ON THE SERVER, inside the backend folder, after the new
# code is in place (git pull or rsync). Installs deps, migrates, reloads PM2, checks health.
set -euo pipefail
cd "$(dirname "$0")/.."

[ -f .env ] || { echo "backend/.env is missing (copy .env.production.example)"; exit 1; }
PORT=$(grep -E '^PORT=' .env | cut -d= -f2 | tr -d '[:space:]'); PORT=${PORT:-5000}

echo "→ Installing production dependencies"
npm ci --omit=dev

echo "→ Running database migrations"
NODE_ENV=production npx sequelize-cli db:migrate

echo "→ Starting / reloading the API"
pm2 startOrReload ecosystem.config.cjs --env production
pm2 save >/dev/null

echo "→ Health check"
curl -fsS --retry 10 --retry-delay 2 --retry-connrefused "http://127.0.0.1:${PORT}/health" && echo
echo "✓ Backend deployed"
