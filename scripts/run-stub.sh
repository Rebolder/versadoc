#!/bin/bash
# Запуск имитатора сервиса языковой модели (порт 9090; STUB_PORT меняет порт)
cd "$(dirname "$0")/.."
exec java -Dstdout.encoding=UTF-8 -Dstderr.encoding=UTF-8 -cp "server/versadoc.jar:$(scripts/classpath.sh)" versadoc.stub.LlmStub
