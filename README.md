# VersaDoc — система версионирования документов с ассистентом на основе RAG

Прототип к пояснительной записке (КТ2). Серверная часть — Java 21 без внешних фреймворков (HTTP-сервер JDK, JDBC, Jackson),
база данных — PostgreSQL 16 + pgvector, клиент — React + TypeScript + MUI. Программный интерфейс описан в `api/openapi.yaml`.

## Состав

| Каталог | Содержимое |
|---|---|
| `api/` | спецификация OpenAPI 3.0 (контракт REST API) |
| `db/` | схема БД (`01_schema.sql`, она же миграция `migration/V1__schema.sql`), тестовые данные, запросы Q1–Q12 |
| `server/src/main/java/versadoc/` | сервер: `algo` (алгоритмы), `service` (сценарии), `web` (HTTP), `db`, `security`, `adapters`, `stub` (имитатор модели), `tools` (наполнение демо-данными) |
| `server/src/test/java/` | тесты: `AlgoTests`, `UnitTests`, `IntegrationTests` |
| `web/` | исходный код клиента (`src`), готовая сборка (`dist`), перечень идентификаторов для тестов (`TESTIDS.md`) |
| `eval/` | демонстрационный корпус (12 документов), 50 контрольных вопросов, скрипты оценки, нагрузки, UI-сценарии и снимки экранов |
| `deploy/`, `docker-compose.yml` | развёртывание в контейнерах |
| `scripts/` | сборка, запуск, тесты, покрытие, нагрузка, резервное копирование и восстановление |

## Быстрый запуск в контейнерах

```bash
cp deploy/.env.example .env          # задайте DB_PASSWORD, JWT_SECRET (≥ 32 символов), ADMIN_PASSWORD
docker compose --profile stub up -d --build
# открыть http://localhost  (вход: ADMIN_EMAIL / ADMIN_PASSWORD из .env)
```

Профиль `stub` запускает имитатор языковой модели. Для реальной модели задайте `LLM_URL`, `LLM_API_KEY`, `EMBEDDING_MODEL`,
`CHAT_MODEL` (OpenAI-совместимый интерфейс: `POST /embeddings`, `POST /chat/completions`), размерность векторов — 1024 (`EMBEDDING_DIM`).
Для работы по HTTPS раскомментируйте блок в `deploy/nginx.conf`.

Для локальной Ollama на Windows с Docker Desktop задайте в `.env`:

```dotenv
LLM_URL=http://host.docker.internal:11434/v1
LLM_API_KEY=
EMBEDDING_MODEL=qwen3-embedding:0.6b
CHAT_MODEL=gemma4:e4b
RAG_MIN_SCORE=0.15
```

Эти модели должны быть загружены в Ollama (`ollama pull qwen3-embedding:0.6b` и `ollama pull gemma4:e4b`). Затем запустите `docker compose up -d --build app`. Модель эмбеддингов выдаёт векторы размерности 1024, соответствующей схеме базы данных. Порог `0.15` — стартовое значение для этой модели: на контрольном вопросе по документу обнаружен релевантный фрагмент со сходством `0.18`.

### Установка и запуск в Windows

Соберите установочный пакет:

```powershell
dotnet publish .\installer\VersaDoc.Launcher\VersaDoc.Launcher.csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true
& "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe" .\installer\VersaDoc.iss
```

Запустите `installer\dist\VersaDoc-Setup.exe`. Установщик создаст ярлык. При первом запуске приложение попросит настроить учётную запись администратора и автоматически создаст локальные секреты. При последующих запусках VersaDoc сам откроет Docker Desktop и Ollama при необходимости, дождётся их готовности, проверит модели, поднимет контейнеры и откроет приложение в браузере (`http://localhost:8085`). При отсутствии моделей лаунчер предложит скачать их. Docker Desktop и Ollama устанавливаются отдельно.

Сканированные PDF распознаются локальным Tesseract (языки `rus` и `eng`); OCR выполняется для страниц без текстового слоя в PDF размером до 50 страниц. В Docker-образе Tesseract устанавливается автоматически. При запуске без Docker установите `tesseract-ocr`, `tesseract-ocr-rus` и `tesseract-ocr-eng` до старта сервера. Содержимое документов не отправляется OCR-сервису.

Docker-образ собирается с Tesseract и языковыми данными для OCR. Образ, миграция и запуск контейнера проверены; отдельный UI-прогон использует изолированную базу и имитатор модели.

## Запуск без контейнеров (Ubuntu 24.04)

```bash
sudo apt install openjdk-21-jdk-headless postgresql-16 postgresql-16-pgvector \
  libpostgresql-jdbc-java libjackson2-core-java libjackson2-databind-java libjackson2-annotations-java libjbcrypt-java \
  libpdfbox2-java libfontbox2-java libcommons-logging-java libjakarta-mail-java libjakarta-activation-java \
  tesseract-ocr tesseract-ocr-rus tesseract-ocr-eng
sudo bash scripts/db-init.sh versadoc versadoc          # роль, БД и расширения vector, pg_trgm
bash scripts/build.sh                                   # server/versadoc.jar
bash scripts/run-stub.sh &                              # имитатор модели на порту 9090 (или укажите LLM_URL реальной модели)
JWT_SECRET=<не менее 32 символов> ADMIN_EMAIL=admin@example.org ADMIN_PASSWORD=<пароль> \
  DB_URL=jdbc:postgresql://127.0.0.1:5432/versadoc LLM_URL=http://127.0.0.1:9090 RAG_MIN_SCORE=0.15 bash scripts/run-server.sh
```

При запуске сервер применяет миграции, создаёт администратора (если его нет) и открывается на `http://localhost:8080`.
Для `qwen3-embedding:0.6b` используйте стартовый порог `RAG_MIN_SCORE=0.15`: значение по умолчанию `0.45` может отсеивать релевантные фрагменты. Проверяйте и подбирайте порог на контрольных вопросах для выбранной модели.
Для прогона оценки качества (50 вопросов подряд) задайте `ASSISTANT_RATE_PER_MIN=1000`: по умолчанию действует ограничение 20 вопросов в минуту.
Полный перечень параметров — в `server/src/main/java/versadoc/Config.java` и `deploy/.env.example`.

Демонстрационные данные (12 документов, пользователи `boris@`, `vera@`, `dmitry@example.org`; пароль у них тот же, что передан скрипту третьим аргументом, т. е. пароль администратора):

```bash
java -cp "server/versadoc.jar:$(scripts/classpath.sh)" versadoc.tools.SeedDemo http://localhost:8080 admin@example.org <пароль> eval
```

## Тесты и проверки

| Команда | Что проверяется |
|---|---|
| `bash scripts/test.sh` | модульные и интеграционные тесты (нужен запущенный PostgreSQL) |
| `bash scripts/coverage.sh` | то же с измерением покрытия JaCoCo |
| `python3 eval/run_eval.py` | 50 контрольных вопросов ассистенту (NFR-03) |
| `bash scripts/perf.sh` | нагрузка: 1000 документов, 10 000 версий, 20 000 фрагментов (NFR-04, NFR-05) |
| `psql -d <БД> -f eval/db_checks.sql` | ограничения целостности БД (NFR-01, NFR-13, NFR-14) |
| `cd eval/ui && npm ci && npx playwright install chromium && npm test` | браузерные сценарии, включая мобильную ширину 375 px (нужны Node и Chromium) |
| `bash scripts/backup.sh` / `scripts/restore.sh` | резервная копия и восстановление БД и файлов (NFR-10) |

## Ограничения прототипа

* Метрики retrieval на контрольном наборе не являются формальной проверкой истинности каждого утверждения, сформированного моделью; важные сведения нужно сверять с источниками.
* OCR доступен для сканированных PDF размером до 50 страниц и требует языковые данные Tesseract `rus` и `eng`.
* Для оценки качества ответов используйте реальную языковую модель; результаты имитатора не отражают её поведение. Точность семантических утверждений не является формальной метрикой текущего контрольного набора.
