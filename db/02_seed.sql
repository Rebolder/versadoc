-- Тестовые данные (для проверки запросов и ограничений)
INSERT INTO users (email, full_name, password_hash) VALUES
    ('anna@example.org',  'Анна Иванова',   '$2a$12$testhashtesthashtesthashtesthashtesthashtesthashtesthash'),
    ('boris@example.org', 'Борис Соколов',  '$2a$12$testhashtesthashtesthashtesthashtesthashtesthashtesthash'),
    ('vera@example.org',  'Вера Лебедева',  '$2a$12$testhashtesthashtesthashtesthashtesthashtesthashtesthash'),
    ('dmitry@example.org','Дмитрий Орлов',  '$2a$12$testhashtesthashtesthashtesthashtesthashtesthashtesthash');
INSERT INTO workspaces (name, description) VALUES ('Бухгалтерия', 'Документы бухгалтерии'), ('ИТ-отдел', 'Документы ИТ-отдела');
-- роли: Анна – администратор; Борис – автор в «Бухгалтерии»; Вера – читатель в обоих; Дмитрий – автор в «ИТ-отделе», читатель в «Бухгалтерии»
INSERT INTO workspace_members (workspace_id, user_id, role_id) VALUES
    (1, 1, 3), (2, 1, 3), (1, 2, 2), (1, 3, 1), (2, 3, 1), (2, 4, 2), (1, 4, 1);
INSERT INTO documents (workspace_id, type_id, owner_id, title, created_at) VALUES
    (1, 1, 2, 'Регламент предоставления отпусков',            '2026-01-10 09:00+00'),
    (1, 2, 2, 'Инструкция по заполнению авансового отчёта',   '2026-02-03 09:00+00'),
    (2, 2, 4, 'Инструкция по резервному копированию',         '2026-03-15 09:00+00'),
    (2, 3, 4, 'Техническое задание на портал сотрудников',    '2026-04-01 09:00+00');

CREATE FUNCTION h(t text) RETURNS char(64) LANGUAGE sql IMMUTABLE AS $$ SELECT encode(sha256(convert_to(t, 'UTF8')), 'hex') $$;

INSERT INTO document_versions (document_id, version_major, version_minor, author_id, status, content_text, content_hash, change_note, change_summary, created_at, published_at, replaced_at) VALUES
    (1, 1, 0, 2, 'REPLACED',  'Отпуск предоставляется по заявлению сотрудника не позднее чем за 14 дней.', h('Отпуск предоставляется по заявлению сотрудника не позднее чем за 14 дней.'),
        'Первая редакция', NULL, '2026-01-10 09:00+00', '2026-01-12 10:00+00', '2026-03-01 10:00+00'),
    (1, 2, 0, 2, 'PUBLISHED', 'Отпуск предоставляется по заявлению сотрудника не позднее чем за 10 дней. Отпуск без сохранения заработной платы оформляется отдельным приказом.',
        h('Отпуск предоставляется по заявлению сотрудника не позднее чем за 10 дней. Отпуск без сохранения заработной платы оформляется отдельным приказом.'),
        'Сокращён срок подачи заявления', 'Срок подачи заявления сокращён с 14 до 10 дней; добавлен порядок отпуска без сохранения заработной платы.', '2026-03-01 09:00+00', '2026-03-01 10:00+00', NULL),
    (1, 2, 1, 2, 'DRAFT',     'Отпуск предоставляется по заявлению сотрудника не позднее чем за 10 дней. Отпуск без сохранения заработной платы оформляется приказом руководителя.',
        h('Отпуск предоставляется по заявлению сотрудника не позднее чем за 10 дней. Отпуск без сохранения заработной платы оформляется приказом руководителя.'),
        'Редакционная правка', NULL, '2026-04-20 09:00+00', NULL, NULL),
    (2, 1, 0, 2, 'PUBLISHED', 'Авансовый отчёт сдаётся в течение трёх рабочих дней после возвращения из командировки.',
        h('Авансовый отчёт сдаётся в течение трёх рабочих дней после возвращения из командировки.'), 'Первая редакция', NULL, '2026-02-03 09:00+00', '2026-02-04 10:00+00', NULL),
    (3, 1, 0, 4, 'PUBLISHED', 'Резервное копирование базы данных выполняется ежедневно в 02:00. Копии хранятся 30 дней.',
        h('Резервное копирование базы данных выполняется ежедневно в 02:00. Копии хранятся 30 дней.'), 'Первая редакция', NULL, '2026-03-15 09:00+00', '2026-03-16 10:00+00', NULL),
    (4, 1, 0, 4, 'DRAFT',     'Портал сотрудников должен обеспечивать вход по корпоративной учётной записи.',
        h('Портал сотрудников должен обеспечивать вход по корпоративной учётной записи.'), 'Черновик ТЗ', NULL, '2026-04-01 09:00+00', NULL, NULL);

-- детерминированные псевдослучайные векторы для проверки запросов
CREATE FUNCTION rv(seed int) RETURNS vector LANGUAGE sql VOLATILE AS $$
    SELECT (SELECT array_agg(((hashtext(seed::text || ':' || g) % 1000) / 1000.0)::real) FROM generate_series(1, 1024) g)::vector(1024) $$;

INSERT INTO chunks (version_id, ordinal, section_title, chunk_text, embedding) VALUES
    (1, 1, '1. Общие положения', 'Отпуск предоставляется по заявлению сотрудника не позднее чем за 14 дней.', rv(1)),
    (2, 1, '1. Общие положения', 'Отпуск предоставляется по заявлению сотрудника не позднее чем за 10 дней.', rv(2)),
    (2, 2, '2. Отпуск без сохранения заработной платы', 'Отпуск без сохранения заработной платы оформляется отдельным приказом.', rv(3)),
    (4, 1, '1. Сроки сдачи', 'Авансовый отчёт сдаётся в течение трёх рабочих дней после возвращения из командировки.', rv(4)),
    (5, 1, '1. Периодичность', 'Резервное копирование базы данных выполняется ежедневно в 02:00. Копии хранятся 30 дней.', rv(5));
INSERT INTO index_jobs (version_id, status, attempts, finished_at) VALUES (2, 'DONE', 1, '2026-03-01 10:01+00'), (4, 'DONE', 1, '2026-02-04 10:01+00'), (5, 'DONE', 1, '2026-03-16 10:01+00');
INSERT INTO chat_sessions (user_id, workspace_id, as_of_date) VALUES (3, NULL, NULL), (3, 1, '2026-02-15');
INSERT INTO chat_messages (session_id, role, content, is_refusal, rating, created_at) VALUES
    (1, 'user',      'За сколько дней нужно подавать заявление на отпуск?', false, NULL, '2026-04-21 10:00+00'),
    (1, 'assistant', 'Заявление подаётся не позднее чем за 10 дней [1].',   false, 1,    '2026-04-21 10:00:03+00'),
    (2, 'user',      'Какой срок подачи заявления на отпуск действовал в феврале?', false, NULL, '2026-04-21 10:05+00'),
    (2, 'assistant', 'На 15.02.2026 действовал срок 14 дней [1].', false, NULL, '2026-04-21 10:05:04+00');
INSERT INTO citations (message_id, chunk_id, rank, score) VALUES (2, 2, 1, 0.83), (4, 1, 1, 0.79);
INSERT INTO audit_log (user_id, action, entity_type, entity_id, details, created_at) VALUES
    (2, 'VERSION_SAVED',     'document_version', 2, '{"version":"2.0"}', '2026-03-01 09:00+00'),
    (2, 'VERSION_PUBLISHED', 'document_version', 2, '{"version":"2.0","replaced":1}', '2026-03-01 10:00+00'),
    (NULL, 'INDEX_DONE',     'document_version', 2, NULL, '2026-03-01 10:01+00'),
    (3, 'ASSISTANT_QUERY',   'chat_message',     1, NULL, '2026-04-21 10:00+00');
SELECT 'users' t, count(*) FROM users UNION ALL SELECT 'versions', count(*) FROM document_versions UNION ALL SELECT 'chunks', count(*) FROM chunks;
