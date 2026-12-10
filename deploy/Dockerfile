# Образ приложения VersaDoc: веб-клиент (Node) + сервер (Java 21 без внешних сборщиков, библиотеки из пакетов Ubuntu).
FROM node:22-alpine AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM ubuntu:24.04
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
      openjdk-21-jdk-headless curl ca-certificates tesseract-ocr tesseract-ocr-rus tesseract-ocr-eng \
      libpostgresql-jdbc-java libjackson2-core-java libjackson2-databind-java libjackson2-annotations-java \
      libjbcrypt-java libpdfbox2-java libfontbox2-java libcommons-logging-java libjakarta-mail-java libjakarta-activation-java \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --create-home --uid 10001 versadoc
WORKDIR /app
COPY scripts/ scripts/
COPY db/ db/
COPY server/src/main server/src/main
RUN bash scripts/build.sh && rm -rf server/src
COPY --from=web /web/dist web/dist
RUN mkdir -p /data/files && chown -R versadoc /data /app
USER versadoc
ENV VERSADOC_PORT=8080 FILES_DIR=/data/files MIGRATIONS_DIR=db/migration STATIC_DIR=web/dist
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s CMD curl -fs http://localhost:8080/api/v1/health || exit 1
CMD ["bash", "scripts/run-server.sh"]
