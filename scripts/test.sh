#!/bin/bash
# Полный прогон тестов: модульные (алгоритмы и безопасность) и интеграционные (сервер + PostgreSQL + имитатор модели).
# Требуется запущенный PostgreSQL с расширениями vector и pg_trgm (см. scripts/db-init.sh).
set -e
cd "$(dirname "$0")/.."
bash scripts/build.sh >/dev/null 2>&1 || bash scripts/build.sh
J=/usr/share/java
CP="server/out:$(bash scripts/classpath.sh)"
OUT=${TEST_OUT:-server/test-out}
rm -rf "$OUT" && mkdir -p "$OUT"
javac -encoding UTF-8 -Xlint:-serial -d "$OUT" -cp "$CP" server/src/test/java/*.java 2>&1 | grep -v "Picked up" || true
echo "== Модульные тесты алгоритмов =="; java -Dstdout.encoding=UTF-8 -cp "$OUT:$CP" AlgoTests 2>&1 | grep -v "Picked up" | tee "$OUT/algo.log" | tail -1
if [ -f server/src/test/java/UnitTests.java ]; then echo "== Модульные тесты безопасности и адаптеров =="; java -Dstdout.encoding=UTF-8 -cp "$OUT:$CP" UnitTests 2>&1 | grep -v "Picked up" | tee "$OUT/unit.log" | tail -1; fi
echo "== Интеграционные тесты =="
su postgres -c "psql -q -c 'DROP DATABASE IF EXISTS versadoc_test'" ; bash scripts/db-init.sh versadoc_test versadoc >/dev/null 2>&1
(cd server && java -Dstdout.encoding=UTF-8 -cp "../$OUT:out:$(bash ../scripts/classpath.sh)" IntegrationTests 2>&1 | grep -v "Picked up" | tee "../$OUT/integration.log" | tail -1)
