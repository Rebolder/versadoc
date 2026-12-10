#!/bin/bash
# Создание роли и базы данных PostgreSQL 16 с расширениями pgvector и pg_trgm (выполняется от имени postgres).
# Использование: scripts/db-init.sh [имя_базы] [пароль_роли]
DB="${1:-versadoc}"; PW="${2:-versadoc}"
su postgres -c "psql -v ON_ERROR_STOP=1" <<SQL
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'versadoc') THEN CREATE ROLE versadoc LOGIN PASSWORD '$PW'; END IF;
END \$\$;
SELECT 'CREATE DATABASE "$DB" OWNER versadoc ENCODING ''UTF8''' WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = '$DB')\gexec
SQL
su postgres -c "psql -v ON_ERROR_STOP=1 -d '$DB' -c 'CREATE EXTENSION IF NOT EXISTS vector' -c 'CREATE EXTENSION IF NOT EXISTS pg_trgm'"
