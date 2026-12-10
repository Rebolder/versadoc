#!/bin/bash
# Восстановление из копии. Использование: restore.sh файл_БД.dump файл_файлов.tar.gz [имя_БД] [каталог_файлов]
# Переменная APP_ROLE — пользователь приложения (владелец объектов; по умолчанию текущий пользователь).
# Целевая БД создаётся заново (существующая с тем же именем удаляется). Расширения vector и pg_trgm создаёт сама копия.
set -euo pipefail
DUMP=$1; FILESARC=$2; DB=${3:-${DB_NAME:-versadoc}}; FILES=${4:-${FILES_DIR:-data/files}}
ROLE=${APP_ROLE:-$(psql -At -d postgres -c 'select current_user')}   # владелец БД и объектов (пользователь приложения)
dropdb --if-exists "$DB"; createdb -O "$ROLE" "$DB"
psql -q -d "$DB" -c 'CREATE EXTENSION IF NOT EXISTS vector' -c 'CREATE EXTENSION IF NOT EXISTS pg_trgm'
pg_restore --no-owner --role="$ROLE" -d "$DB" "$DUMP" 2>&1 | grep -v "already exists" || true
mkdir -p "$FILES"; tar -xzf "$FILESARC" -C "$FILES"
echo "Восстановлено: БД $DB, файлы в $FILES"
