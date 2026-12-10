#!/bin/bash
# Нагрузочная проверка на отдельной БД versadoc_perf (1000 документов, 10 000 версий, 20 000 фрагментов).
set -e
cd "$(dirname "$0")/.."
su postgres -c "psql -q -c 'DROP DATABASE IF EXISTS versadoc_perf'"; bash scripts/db-init.sh versadoc_perf versadoc >/dev/null 2>&1
mkdir -p data/perf-files
STATIC_DIR=web/dist FILES_DIR=data/perf-files VERSADOC_PORT=8082 JWT_SECRET=perf-secret-perf-secret-perf-secret-12 DB_URL=jdbc:postgresql://127.0.0.1:5432/versadoc_perf \
  ADMIN_EMAIL=anna@example.org ADMIN_PASSWORD=VersaDoc-2026 BCRYPT_COST=6 RAG_MIN_SCORE=0.15 ASSISTANT_RATE_PER_MIN=100000 LLM_URL=http://127.0.0.1:9090 \
  bash scripts/run-server.sh > data/perf-server.log 2>&1 &
PID=$!
trap "kill $PID 2>/dev/null" EXIT
for i in $(seq 1 30); do curl -sf localhost:8082/api/v1/health >/dev/null && break; sleep 1; done
python3 eval/perf.py http://localhost:8082
