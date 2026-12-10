#!/bin/bash
# Запуск серверного приложения (параметры – переменные окружения, см. README.md и deploy/.env.example)
cd "$(dirname "$0")/.."
: "${JWT_SECRET:?Задайте JWT_SECRET (не менее 32 символов)}"
export MIGRATIONS_DIR="${MIGRATIONS_DIR:-db/migration}" STATIC_DIR="${STATIC_DIR:-web/dist}" FILES_DIR="${FILES_DIR:-data/files}"
exec java -Dstdout.encoding=UTF-8 -Dstderr.encoding=UTF-8 -cp "server/versadoc.jar:$(scripts/classpath.sh)" versadoc.App
