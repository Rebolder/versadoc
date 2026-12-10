#!/bin/bash
# Покрытие кода тестами (JaCoCo 0.8.11). Запускает все три набора тестов с агентом и печатает сводку по пакетам.
set -e
cd "$(dirname "$0")/.."
J=/usr/share/java
JC="$J/org.jacoco.core.jar:$J/asm.jar:$J/asm-commons.jar:$J/asm-tree.jar:$J/asm-analysis.jar"
# пакет org.jacoco.agent.rt из дистрибутива ОС не содержит атрибута Premain-Class — добавляем его
W=$(mktemp -d); (cd "$W" && unzip -q $J/org.jacoco.agent.rt.jar && printf 'Premain-Class: org.jacoco.agent.rt.internal.PreMain\nCan-Redefine-Classes: true\n' > m.txt && jar cfm "$OLDPWD/server/jacocoagent.jar" m.txt org)
AGENT=$PWD/server/jacocoagent.jar
CP="server/out:$(bash scripts/classpath.sh):$JC"
OUT=server/test-out; mkdir -p "$OUT"; rm -f "$OUT/jacoco.exec"
AG="-javaagent:$AGENT=destfile=$PWD/$OUT/jacoco.exec,includes=versadoc.*,append=true"
bash scripts/test.sh >/dev/null 2>&1 || true   # компиляция тестов
java $AG -Dstdout.encoding=UTF-8 -cp "$OUT:$CP" AlgoTests >/dev/null 2>&1
java $AG -Dstdout.encoding=UTF-8 -cp "$OUT:$CP" UnitTests >/dev/null 2>&1
su postgres -c "psql -q -c 'DROP DATABASE IF EXISTS versadoc_test'"; bash scripts/db-init.sh versadoc_test versadoc >/dev/null 2>&1
(cd server && java $AG -Dstdout.encoding=UTF-8 -cp "../$OUT:out:$(bash ../scripts/classpath.sh):$JC" IntegrationTests 2>&1 | tail -1)
mkdir -p "$OUT/cov"
javac -d "$OUT/cov" -cp "$J/org.jacoco.core.jar:$J/org.jacoco.report.jar:$J/asm.jar:$J/asm-commons.jar:$J/asm-tree.jar" server/src/tools/CovReport.java
java -Dstdout.encoding=UTF-8 -cp "$OUT/cov:$J/org.jacoco.core.jar:$J/org.jacoco.report.jar:$J/asm.jar:$J/asm-commons.jar:$J/asm-tree.jar:$J/asm-analysis.jar" CovReport "$OUT/jacoco.exec" server/out | tee "$OUT/coverage.txt"
