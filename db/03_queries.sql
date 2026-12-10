-- Запросы с обработкой связанных данных (параметры задаются через \set; в приложении – именованные параметры)
\set uid 3
\set ws 1
\set doc 1
\set q_vec '(SELECT embedding FROM chunks WHERE chunk_id = 2)'
\set as_of '2026-02-15'
\set msg 2
\set date_from '2026-01-01'
\set date_to '2026-12-31'

\echo '--- Q1. Каталог: актуальные документы доступных пользователю пространств (фильтр по типу, поиск по названию, сортировка по дате публикации)'
SELECT d.document_id, d.title, t.name AS doc_type, w.name AS workspace,
       v.version_major || '.' || v.version_minor AS version, v.published_at, u.full_name AS author
FROM documents d
JOIN workspaces w       ON w.workspace_id = d.workspace_id
JOIN document_types t   ON t.type_id = d.type_id
JOIN document_versions v ON v.document_id = d.document_id AND v.status = 'PUBLISHED'
JOIN users u            ON u.user_id = v.author_id
WHERE EXISTS (SELECT 1 FROM workspace_members m WHERE m.workspace_id = d.workspace_id AND m.user_id = :uid)
  AND d.title ILIKE '%' || 'инструкция' || '%'
  AND t.type_id = 2
ORDER BY v.published_at DESC, d.title
LIMIT 20 OFFSET 0;

\echo '--- Q2. История версий документа (автор, статус, даты, комментарий, число фрагментов)'
SELECT v.version_major || '.' || v.version_minor AS version, v.status, u.full_name AS author, v.created_at, v.published_at, v.replaced_at,
       v.change_note, COUNT(c.chunk_id) AS chunks
FROM document_versions v
JOIN users u ON u.user_id = v.author_id
LEFT JOIN chunks c ON c.version_id = v.version_id
WHERE v.document_id = :doc
GROUP BY v.version_id, u.full_name
ORDER BY v.version_major DESC, v.version_minor DESC;

\echo '--- Q3. Векторный поиск: ближайшие фрагменты опубликованных версий доступных пространств'
SELECT c.chunk_id, d.title, v.version_major || '.' || v.version_minor AS version, c.section_title,
       1 - (c.embedding <=> :q_vec) AS score
FROM chunks c
JOIN document_versions v ON v.version_id = c.version_id AND v.status = 'PUBLISHED'
JOIN documents d         ON d.document_id = v.document_id
WHERE d.workspace_id IN (SELECT m.workspace_id FROM workspace_members m WHERE m.user_id = :uid)
ORDER BY c.embedding <=> :q_vec
LIMIT 5;

\echo '--- Q4. Режим «на дату»: фрагменты версий, действовавших на указанную дату'
SELECT c.chunk_id, d.title, v.version_major || '.' || v.version_minor AS version, v.status, c.section_title,
       1 - (c.embedding <=> :q_vec) AS score
FROM chunks c
JOIN document_versions v ON v.version_id = c.version_id
JOIN documents d         ON d.document_id = v.document_id
WHERE d.workspace_id IN (SELECT m.workspace_id FROM workspace_members m WHERE m.user_id = :uid)
  AND v.published_at <= :'as_of'::date + 1
  AND (v.replaced_at IS NULL OR v.replaced_at > :'as_of'::date + 1)
ORDER BY c.embedding <=> :q_vec
LIMIT 5;

\echo '--- Q5. Источники ответа: документ, версия, раздел для сообщения ассистента'
SELECT ci.rank, ci.score, d.title, v.version_major || '.' || v.version_minor AS version, v.status, c.section_title
FROM citations ci
JOIN chunks c            ON c.chunk_id = ci.chunk_id
JOIN document_versions v ON v.version_id = c.version_id
JOIN documents d         ON d.document_id = v.document_id
WHERE ci.message_id = :msg
ORDER BY ci.rank;

\echo '--- Q6. Отчёт: версии и публикации по пространствам и авторам за период'
SELECT w.name AS workspace, u.full_name AS author,
       COUNT(*) AS versions_saved,
       COUNT(*) FILTER (WHERE v.published_at IS NOT NULL) AS versions_published
FROM document_versions v
JOIN documents d  ON d.document_id = v.document_id
JOIN workspaces w ON w.workspace_id = d.workspace_id
JOIN users u      ON u.user_id = v.author_id
WHERE v.created_at >= :'date_from'::date AND v.created_at < :'date_to'::date + 1
GROUP BY w.name, u.full_name
ORDER BY w.name, versions_saved DESC;

\echo '--- Q7. Журнал аудита с фильтрами по пользователю и типу объекта'
SELECT a.created_at, COALESCE(u.full_name, 'система') AS actor, a.action, a.entity_type, a.entity_id, a.details
FROM audit_log a
LEFT JOIN users u ON u.user_id = a.user_id
WHERE a.entity_type = 'document_version'
ORDER BY a.created_at DESC
LIMIT 50;

\echo '--- Q8. Проверка права: роли пользователя в пространстве документа'
SELECT r.code
FROM documents d
JOIN workspace_members m ON m.workspace_id = d.workspace_id AND m.user_id = :uid
JOIN roles r             ON r.role_id = m.role_id
WHERE d.document_id = :doc;

\echo '--- Q9. Очередь индексации: возврат зависших заданий и захват следующего (параллельные исполнители не пересекаются)'
BEGIN;
UPDATE index_jobs SET status = 'FAILED', error_text = 'Превышено время выполнения', next_attempt_at = now()
WHERE status = 'RUNNING' AND next_attempt_at <= now();
WITH next AS (
    SELECT j.job_id FROM index_jobs j
    WHERE j.status IN ('PENDING', 'FAILED') AND j.attempts < 5 AND j.next_attempt_at <= now()
    ORDER BY j.next_attempt_at
    FOR UPDATE SKIP LOCKED LIMIT 1)
UPDATE index_jobs j SET status = 'RUNNING', attempts = j.attempts + 1, next_attempt_at = now() + interval '10 minutes'
FROM next WHERE j.job_id = next.job_id
RETURNING j.job_id, j.version_id, j.attempts;
ROLLBACK;

\echo '--- Q10. Рейтинг ответов ассистента по документам (доля положительных оценок)'
SELECT d.title, COUNT(*) AS answers, ROUND(AVG((m.rating = 1)::int) * 100) AS positive_pct
FROM chat_messages m
JOIN citations ci        ON ci.message_id = m.message_id
JOIN chunks c            ON c.chunk_id = ci.chunk_id
JOIN document_versions v ON v.version_id = c.version_id
JOIN documents d         ON d.document_id = v.document_id
WHERE m.role = 'assistant' AND m.rating IS NOT NULL
GROUP BY d.title;

\echo '--- Q11. Сводка: число версий и документов по статусам'
SELECT v.status, COUNT(*) AS versions, COUNT(DISTINCT v.document_id) AS documents
FROM document_versions v
GROUP BY v.status
ORDER BY v.status;

\echo '--- Q12. Использование ассистента за период: вопросы, ответы, отказы и доля отказов'
SELECT COUNT(*) FILTER (WHERE m.role = 'user')                       AS questions,
       COUNT(*) FILTER (WHERE m.role = 'assistant')                  AS answers,
       COUNT(*) FILTER (WHERE m.role = 'assistant' AND m.is_refusal) AS refusals,
       ROUND(100.0 * COUNT(*) FILTER (WHERE m.role = 'assistant' AND m.is_refusal)
             / NULLIF(COUNT(*) FILTER (WHERE m.role = 'assistant'), 0), 1) AS refusal_pct
FROM chat_messages m
WHERE m.created_at >= :'date_from'::date AND m.created_at < :'date_to'::date + 1;
