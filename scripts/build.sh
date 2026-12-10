#!/bin/bash
# Сборка серверной части (JDK 21) без Maven: компиляция в out/ и упаковка в versadoc.jar.
set -e
cd "$(dirname "$0")/../server"
J=/usr/share/java
CP="$J/postgresql.jar:$J/jackson-core.jar:$J/jackson-databind.jar:$J/jackson-annotations.jar:$J/jbcrypt.jar:$J/pdfbox2.jar:$J/fontbox2.jar:$J/commons-logging.jar:$J/jakarta-mail.jar"
rm -rf out && mkdir out
javac -encoding UTF-8 -Xlint:-serial -d out -cp "$CP" $(find src/main/java -name '*.java')
jar --create --file versadoc.jar --main-class versadoc.App -C out .
echo "Собрано: server/versadoc.jar"
