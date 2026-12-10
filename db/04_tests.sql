-- Проверка ограничений целостности: тесты T1–T16 должны завершиться ожидаемой ошибкой, T17–T18 – успешно выполненной операцией (PASS)
\set QUIET on
CREATE TEMP TABLE t_result (name text, ok boolean, got text);

CREATE FUNCTION pg_temp.expect_error(p_name text, p_sql text, p_state text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    BEGIN
        EXECUTE p_sql;
        INSERT INTO t_result VALUES (p_name, false, 'ошибка не возникла');
    EXCEPTION WHEN OTHERS THEN
        INSERT INTO t_result VALUES (p_name, SQLSTATE = p_state, SQLSTATE || ' ' || SQLERRM);
    END;
END $$;

-- Проверка допустимой операции: выполняются команды, затем условие; изменения теста отменяются
CREATE FUNCTION pg_temp.expect_ok(p_name text, p_sql text[], p_check text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r boolean := false; msg text := 'выполнено, изменения отменены'; q text;
BEGIN
    BEGIN
        FOREACH q IN ARRAY p_sql LOOP EXECUTE q; END LOOP;
        EXECUTE p_check INTO r;
        RAISE EXCEPTION 'откат теста' USING ERRCODE = 'P0001';
    EXCEPTION WHEN OTHERS THEN
        IF SQLSTATE <> 'P0001' THEN r := false; msg := SQLSTATE || ' ' || SQLERRM; END IF;
    END;
    INSERT INTO t_result VALUES (p_name, coalesce(r, false), CASE WHEN coalesce(r, false) THEN msg ELSE coalesce(nullif(msg, 'выполнено, изменения отменены'), 'проверка не пройдена') END);
END $$;

\o /dev/null
SELECT pg_temp.expect_error('T1 две опубликованные версии одного документа',
  $q$UPDATE document_versions SET status = 'PUBLISHED', published_at = now() WHERE version_id = 3$q$, '23505');
SELECT pg_temp.expect_error('T2 изменение текста сохранённой версии',
  $q$UPDATE document_versions SET content_text = 'иной текст' WHERE version_id = 2$q$, '23000');
SELECT pg_temp.expect_error('T3 недопустимый переход REPLACED -> PUBLISHED',
  $q$UPDATE document_versions SET status = 'PUBLISHED', replaced_at = NULL WHERE version_id = 1$q$, '23000');
SELECT pg_temp.expect_error('T4 удаление версии',
  $q$DELETE FROM document_versions WHERE version_id = 6$q$, '23000');
SELECT pg_temp.expect_error('T5 недопустимое значение статуса',
  $q$INSERT INTO document_versions (document_id, version_major, version_minor, author_id, status, content_text, content_hash)
     VALUES (2, 9, 0, 2, 'APPROVED', 'x', repeat('a', 64))$q$, '23514');
SELECT pg_temp.expect_error('T6 повторный номер версии в документе',
  $q$INSERT INTO document_versions (document_id, version_major, version_minor, author_id, content_text, content_hash)
     VALUES (1, 2, 0, 2, 'x', repeat('a', 64))$q$, '23505');
SELECT pg_temp.expect_error('T7 удаление записи журнала аудита',
  $q$DELETE FROM audit_log WHERE log_id = 1$q$, '23000');
SELECT pg_temp.expect_error('T8 повтор e-mail в другом регистре',
  $q$INSERT INTO users (email, full_name, password_hash) VALUES ('ANNA@example.org', 'Дубль', 'x')$q$, '23505');
SELECT pg_temp.expect_error('T9 пустой текст версии',
  $q$INSERT INTO document_versions (document_id, version_major, version_minor, author_id, content_text, content_hash)
     VALUES (2, 1, 1, 2, '   ', repeat('b', 64))$q$, '23514');
SELECT pg_temp.expect_error('T10 источник ответа на несуществующий фрагмент',
  $q$INSERT INTO citations (message_id, chunk_id, rank, score) VALUES (2, 9999, 2, 0.5)$q$, '23503');
SELECT pg_temp.expect_error('T11 оценка пользовательского сообщения',
  $q$UPDATE chat_messages SET rating = 1 WHERE message_id = 1$q$, '23514');
SELECT pg_temp.expect_error('T12 версия без публикации с датой публикации',
  $q$INSERT INTO document_versions (document_id, version_major, version_minor, author_id, status, content_text, content_hash, published_at)
     VALUES (2, 1, 2, 2, 'DRAFT', 'x', repeat('c', 64), now())$q$, '23514');
SELECT pg_temp.expect_error('T13 неверная роль в справочнике',
  $q$INSERT INTO roles (role_id, code, name) VALUES (9, 'reviewer', 'Рецензент')$q$, '23514');
SELECT pg_temp.expect_error('T14 документ в несуществующем пространстве',
  $q$INSERT INTO documents (workspace_id, type_id, owner_id, title) VALUES (99, 1, 1, 'x')$q$, '23503');

SELECT pg_temp.expect_error('T15 удаление фрагмента, на который ссылается источник ответа',
  $q$DELETE FROM chunks WHERE chunk_id = 2$q$, '23503');
SELECT pg_temp.expect_error('T16 удаление документа, у которого есть версии',
  $q$DELETE FROM documents WHERE document_id = 1$q$, '23503');
SELECT pg_temp.expect_ok('T17 переиндексация: вектор фрагмента обновлён, ссылка на фрагмент сохранена',
  ARRAY[$q$UPDATE chunks SET embedding = (SELECT embedding FROM chunks WHERE chunk_id = 1) WHERE chunk_id = 2$q$],
  $q$SELECT (SELECT embedding FROM chunks WHERE chunk_id = 2) = (SELECT embedding FROM chunks WHERE chunk_id = 1) AND EXISTS (SELECT 1 FROM citations WHERE chunk_id = 2)$q$);
SELECT pg_temp.expect_ok('T18 зависшее задание RUNNING возвращается в очередь',
  ARRAY[$q$INSERT INTO index_jobs (version_id, status, attempts, next_attempt_at) VALUES (3, 'RUNNING', 1, now() - interval '1 minute')$q$,
        $q$UPDATE index_jobs SET status = 'FAILED', error_text = 'Превышено время выполнения', next_attempt_at = now() WHERE status = 'RUNNING' AND next_attempt_at <= now()$q$],
  $q$SELECT EXISTS (SELECT 1 FROM index_jobs WHERE version_id = 3 AND status IN ('PENDING', 'FAILED') AND attempts < 5 AND next_attempt_at <= now() AND error_text = 'Превышено время выполнения')$q$);

\o
SELECT name, CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS result, got FROM t_result ORDER BY name;

-- Публикация версии 2.1: одна транзакция, предыдущая версия заменяется первой
BEGIN;
SELECT version_id, status FROM document_versions WHERE document_id = 1 AND status IN ('DRAFT', 'PUBLISHED') ORDER BY version_id FOR UPDATE;
UPDATE document_versions SET status = 'REPLACED', replaced_at = now() WHERE document_id = 1 AND status = 'PUBLISHED';
UPDATE document_versions SET status = 'PUBLISHED', published_at = now() WHERE version_id = 3 AND status = 'DRAFT';
INSERT INTO index_jobs (version_id) VALUES (3);
INSERT INTO audit_log (user_id, action, entity_type, entity_id, details) VALUES (2, 'VERSION_PUBLISHED', 'document_version', 3, '{"replaced": 2}');
SELECT version_id, status FROM document_versions WHERE document_id = 1 ORDER BY version_id;
ROLLBACK;
SELECT 'после отката:' AS note, version_id, status FROM document_versions WHERE document_id = 1 ORDER BY version_id;

-- Ошибка в середине транзакции: изменения откатываются целиком
BEGIN;
UPDATE document_versions SET status = 'REPLACED', replaced_at = now() WHERE version_id = 2;
UPDATE document_versions SET status = 'REPLACED', replaced_at = now() WHERE version_id = 3; -- DRAFT -> REPLACED запрещён
ROLLBACK;
SELECT 'после ошибки и отката:' AS note, version_id, status FROM document_versions WHERE document_id = 1 ORDER BY version_id;
