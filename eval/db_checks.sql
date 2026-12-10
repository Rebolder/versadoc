-- Проверка ограничений целостности БД (NFR-01, NFR-13, NFR-14). Запуск: psql -d versadoc_test -f eval/db_checks.sql
-- Каждая проверка пытается выполнить недопустимую операцию и должна получить ошибку; изменения откатываются.
\set ON_ERROR_STOP off
DO $$
DECLARE v record; r text := '';
BEGIN
    SELECT * INTO v FROM document_versions WHERE status = 'PUBLISHED' ORDER BY version_id LIMIT 1;
    -- 1. повторный номер версии в документе
    BEGIN
        INSERT INTO document_versions (document_id, version_major, version_minor, author_id, content_text, content_hash)
        VALUES (v.document_id, v.version_major, v.version_minor, v.author_id, 'x', repeat('a', 64));
        RAISE NOTICE 'ПРОВАЛ  повторный номер версии принят';
    EXCEPTION WHEN unique_violation THEN RAISE NOTICE 'ОК      повторный номер версии отклонён (unique_violation)'; END;
    -- 2. вторая опубликованная версия документа
    BEGIN
        INSERT INTO document_versions (document_id, version_major, version_minor, author_id, content_text, content_hash, status, published_at)
        VALUES (v.document_id, 99, 0, v.author_id, 'x', repeat('a', 64), 'PUBLISHED', now());
        RAISE NOTICE 'ПРОВАЛ  вторая опубликованная версия принята';
    EXCEPTION WHEN unique_violation THEN RAISE NOTICE 'ОК      вторая опубликованная версия документа отклонена (unique_violation)'; END;
    -- 3. изменение содержимого версии
    BEGIN
        UPDATE document_versions SET content_text = content_text || ' изменено' WHERE version_id = v.version_id;
        RAISE NOTICE 'ПРОВАЛ  содержимое версии изменено';
    EXCEPTION WHEN integrity_constraint_violation THEN RAISE NOTICE 'ОК      изменение содержимого версии отклонено триггером'; END;
    -- 4. удаление версии
    BEGIN
        DELETE FROM document_versions WHERE version_id = v.version_id;
        RAISE NOTICE 'ПРОВАЛ  версия удалена';
    EXCEPTION WHEN integrity_constraint_violation THEN RAISE NOTICE 'ОК      удаление версии отклонено триггером'; END;
    -- 5. недопустимый переход статуса
    BEGIN
        UPDATE document_versions SET status = 'DRAFT', published_at = NULL WHERE version_id = v.version_id;
        RAISE NOTICE 'ПРОВАЛ  переход PUBLISHED -> DRAFT принят';
    EXCEPTION WHEN integrity_constraint_violation OR check_violation THEN RAISE NOTICE 'ОК      переход PUBLISHED -> DRAFT отклонён'; END;
    -- 6. изменение и удаление записей журнала аудита
    BEGIN
        UPDATE audit_log SET action = 'X' WHERE log_id = (SELECT min(log_id) FROM audit_log);
        RAISE NOTICE 'ПРОВАЛ  запись журнала изменена';
    EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'ОК      изменение записи журнала отклонено'; END;
    BEGIN
        DELETE FROM audit_log WHERE log_id = (SELECT min(log_id) FROM audit_log);
        RAISE NOTICE 'ПРОВАЛ  запись журнала удалена';
    EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'ОК      удаление записи журнала отклонено'; END;
    -- 7. версия с пустым текстом
    BEGIN
        INSERT INTO document_versions (document_id, version_major, version_minor, author_id, content_text, content_hash)
        VALUES (v.document_id, 98, 0, v.author_id, '   ', repeat('a', 64));
        RAISE NOTICE 'ПРОВАЛ  пустой текст принят';
    EXCEPTION WHEN check_violation THEN RAISE NOTICE 'ОК      версия с пустым текстом отклонена (check_violation)'; END;
END $$;
