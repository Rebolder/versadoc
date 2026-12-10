-- VersaDoc: схема базы данных (PostgreSQL 16, расширения pg_trgm и pgvector; проверено на PostgreSQL 16.15 и pgvector 0.6.0)
-- Кодировка UTF-8, часовой пояс хранения – UTC (timestamptz).

CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS vector;

-- ───────────── справочники и учётные записи ─────────────
CREATE TABLE roles (
    role_id   smallint PRIMARY KEY,
    code      text NOT NULL UNIQUE CHECK (code IN ('reader', 'author', 'admin')),
    name      text NOT NULL
);

CREATE TABLE users (
    user_id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    email          text NOT NULL CHECK (email ~ '^[^@\s]+@[^@\s]+$'),
    full_name      text NOT NULL CHECK (length(btrim(full_name)) > 0),
    password_hash  text NOT NULL,
    is_active      boolean NOT NULL DEFAULT true,
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_users_email ON users (lower(email));

CREATE TABLE workspaces (
    workspace_id  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name          text NOT NULL UNIQUE CHECK (length(btrim(name)) > 0),
    description   text,
    created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE workspace_members (
    workspace_id  bigint   NOT NULL REFERENCES workspaces (workspace_id) ON DELETE CASCADE,
    user_id       bigint   NOT NULL REFERENCES users (user_id) ON DELETE CASCADE,
    role_id       smallint NOT NULL REFERENCES roles (role_id),
    granted_at    timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, user_id, role_id)
);
CREATE INDEX ix_members_user ON workspace_members (user_id);

CREATE TABLE document_types (
    type_id      smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name         text NOT NULL UNIQUE,
    description  text
);

-- ───────────── документы и версии ─────────────
CREATE TABLE documents (
    document_id   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id  bigint   NOT NULL REFERENCES workspaces (workspace_id),
    type_id       smallint NOT NULL REFERENCES document_types (type_id),
    owner_id      bigint   NOT NULL REFERENCES users (user_id),
    title         text NOT NULL CHECK (length(btrim(title)) > 0),
    created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_documents_workspace_type ON documents (workspace_id, type_id);
CREATE INDEX ix_documents_title_trgm ON documents USING gin (title gin_trgm_ops);

CREATE TABLE document_versions (
    version_id       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    document_id      bigint NOT NULL REFERENCES documents (document_id),
    version_major    integer NOT NULL CHECK (version_major >= 1),
    version_minor    integer NOT NULL CHECK (version_minor >= 0),
    author_id        bigint NOT NULL REFERENCES users (user_id),
    status           text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PUBLISHED', 'REPLACED')),
    content_text     text NOT NULL CHECK (length(btrim(content_text)) > 0),
    content_hash     char(64) NOT NULL CHECK (content_hash ~ '^[0-9a-f]{64}$'),
    source_file_key  text,
    change_note      text,
    change_summary   text,
    created_at       timestamptz NOT NULL DEFAULT now(),
    published_at     timestamptz,
    replaced_at      timestamptz,
    UNIQUE (document_id, version_major, version_minor),
    CONSTRAINT ck_version_dates CHECK (
        (status = 'DRAFT'     AND published_at IS NULL     AND replaced_at IS NULL) OR
        (status = 'PUBLISHED' AND published_at IS NOT NULL AND replaced_at IS NULL) OR
        (status = 'REPLACED'  AND published_at IS NOT NULL AND replaced_at IS NOT NULL AND replaced_at >= published_at))
);
-- единственная актуальная (опубликованная) версия документа
CREATE UNIQUE INDEX uq_one_published_version ON document_versions (document_id) WHERE status = 'PUBLISHED';
CREATE INDEX ix_versions_document_created ON document_versions (document_id, created_at DESC);
CREATE INDEX ix_versions_published_at ON document_versions (published_at) WHERE published_at IS NOT NULL;

-- неизменяемость версий: после создания допускается менять только статус и даты публикации/замены
CREATE FUNCTION trg_version_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Версии документов не удаляются (version_id=%)', OLD.version_id USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    IF NEW.document_id <> OLD.document_id OR NEW.version_major <> OLD.version_major OR NEW.version_minor <> OLD.version_minor
       OR NEW.author_id <> OLD.author_id OR NEW.content_text <> OLD.content_text OR NEW.content_hash <> OLD.content_hash
       OR NEW.source_file_key IS DISTINCT FROM OLD.source_file_key OR NEW.created_at <> OLD.created_at THEN
        RAISE EXCEPTION 'Содержимое версии % изменять нельзя', OLD.version_id USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    IF NEW.status <> OLD.status AND NOT ((OLD.status = 'DRAFT' AND NEW.status = 'PUBLISHED')
                                      OR (OLD.status = 'PUBLISHED' AND NEW.status = 'REPLACED')) THEN
        RAISE EXCEPTION 'Недопустимый переход статуса % -> %', OLD.status, NEW.status USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER version_immutable BEFORE UPDATE OR DELETE ON document_versions
    FOR EACH ROW EXECUTE FUNCTION trg_version_immutable();

-- ───────────── RAG: фрагменты и индексация ─────────────
-- Фрагменты версии не удаляются: на них ссылается citations (внешний ключ без каскада). При переиндексации обновляется только embedding.
CREATE TABLE chunks (
    chunk_id       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    version_id     bigint  NOT NULL REFERENCES document_versions (version_id),
    ordinal        integer NOT NULL CHECK (ordinal >= 1),
    section_title  text,
    chunk_text     text NOT NULL CHECK (length(btrim(chunk_text)) > 0),
    embedding      vector(1024) NOT NULL,
    UNIQUE (version_id, ordinal)
);
CREATE INDEX ix_chunks_embedding ON chunks USING hnsw (embedding vector_cosine_ops) WITH (m = 16, ef_construction = 64);

CREATE TABLE index_jobs (
    job_id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    version_id       bigint NOT NULL REFERENCES document_versions (version_id),
    status           text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'RUNNING', 'DONE', 'FAILED')),
    attempts         integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    error_text       text,
    next_attempt_at  timestamptz NOT NULL DEFAULT now(),
    created_at       timestamptz NOT NULL DEFAULT now(),
    finished_at      timestamptz
);
-- Очередь: для PENDING и FAILED в next_attempt_at хранится срок следующей попытки, для RUNNING – срок окончания аренды (10 минут)
CREATE INDEX ix_jobs_queue ON index_jobs (next_attempt_at) WHERE status IN ('PENDING', 'FAILED', 'RUNNING');
CREATE INDEX ix_jobs_version ON index_jobs (version_id);

-- ───────────── диалоги ассистента ─────────────
CREATE TABLE chat_sessions (
    session_id    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id       bigint NOT NULL REFERENCES users (user_id),
    workspace_id  bigint REFERENCES workspaces (workspace_id),   -- NULL: все доступные пользователю пространства
    as_of_date    date,                                           -- режим «на дату»
    created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_sessions_user ON chat_sessions (user_id, created_at DESC);

CREATE TABLE chat_messages (
    message_id  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    session_id  bigint NOT NULL REFERENCES chat_sessions (session_id) ON DELETE CASCADE,
    role        text NOT NULL CHECK (role IN ('user', 'assistant')),
    content     text NOT NULL,
    is_refusal  boolean NOT NULL DEFAULT false,
    rating      smallint CHECK (rating IN (-1, 1)),
    created_at  timestamptz NOT NULL DEFAULT now(),
    CHECK (role = 'assistant' OR (is_refusal = false AND rating IS NULL))
);
CREATE INDEX ix_messages_session ON chat_messages (session_id, created_at);

CREATE TABLE citations (
    message_id  bigint   NOT NULL REFERENCES chat_messages (message_id) ON DELETE CASCADE,
    chunk_id    bigint   NOT NULL REFERENCES chunks (chunk_id),
    rank        smallint NOT NULL CHECK (rank >= 1),
    score       real     NOT NULL CHECK (score BETWEEN -1 AND 1),
    PRIMARY KEY (message_id, chunk_id)
);
CREATE INDEX ix_citations_chunk ON citations (chunk_id);

-- ───────────── журнал аудита (только добавление) ─────────────
CREATE TABLE audit_log (
    log_id       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id      bigint REFERENCES users (user_id),   -- NULL: действие выполнила система; пользователей не удаляют, а блокируют
    action       text NOT NULL,
    entity_type  text NOT NULL,
    entity_id    bigint,
    details      jsonb,
    created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_audit_created ON audit_log (created_at DESC);
CREATE INDEX ix_audit_entity ON audit_log (entity_type, entity_id);
CREATE INDEX ix_audit_user ON audit_log (user_id, created_at DESC);

CREATE FUNCTION trg_audit_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Журнал аудита доступен только для добавления' USING ERRCODE = 'integrity_constraint_violation';
END $$;
CREATE TRIGGER audit_append_only BEFORE UPDATE OR DELETE ON audit_log
    FOR EACH ROW EXECUTE FUNCTION trg_audit_append_only();

-- ───────────── справочные данные ─────────────
INSERT INTO roles (role_id, code, name) VALUES (1, 'reader', 'Читатель'), (2, 'author', 'Автор'), (3, 'admin', 'Администратор');
INSERT INTO document_types (name, description) VALUES
    ('Регламент', 'Внутренний регламент'), ('Инструкция', 'Рабочая инструкция'), ('Техническое задание', 'Техническое задание на разработку');
