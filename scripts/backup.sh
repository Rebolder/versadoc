#!/bin/bash
# Резервная копия БД (pg_dump, формат custom) и файлового хранилища (tar.gz). Использование: backup.sh [каталог_копий]
# Переменные: PGHOST, PGPORT, PGUSER, PGPASSWORD, DB_NAME (по умолчанию versadoc), FILES_DIR (по умолчанию data/files)
set -euo pipefail
DEST=${1:-backups}; DB=${DB_NAME:-versadoc}; FILES=${FILES_DIR:-data/files}
STAMP=$(date +%Y%m%d-%H%M%S)
mkdir -p "$DEST"
pg_dump -Fc -d "$DB" -f "$DEST/db-$STAMP.dump"
if [ -d "$FILES" ]; then tar -czf "$DEST/files-$STAMP.tar.gz" -C "$FILES" .; else tar -czf "$DEST/files-$STAMP.tar.gz" -T /dev/null; fi
# хранение: копии старше 30 суток удаляются
find "$DEST" -name 'db-*.dump' -mtime +30 -delete; find "$DEST" -name 'files-*.tar.gz' -mtime +30 -delete
echo "Копия создана: $DEST/db-$STAMP.dump, $DEST/files-$STAMP.tar.gz"
