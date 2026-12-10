-- Оценка скорости векторного поиска на синтетическом корпусе (8 000 фрагментов по 1024 числа)
\timing on
INSERT INTO users (email, full_name, password_hash) SELECT 'p' || g || '@example.org', 'P' || g, 'x' FROM generate_series(1, 5) g;
INSERT INTO workspaces (name) SELECT 'WS' || g FROM generate_series(1, 5) g;
INSERT INTO document_types (name) VALUES ('Тип');
INSERT INTO documents (workspace_id, type_id, owner_id, title) SELECT 1 + (g % 5), 1, 1, 'Документ ' || g FROM generate_series(1, 400) g;
INSERT INTO document_versions (document_id, version_major, version_minor, author_id, status, content_text, content_hash, published_at)
    SELECT g, 1, 0, 1, 'PUBLISHED', 'текст ' || g, encode(sha256(convert_to('t' || g, 'UTF8')), 'hex'), now() FROM generate_series(1, 400) g;
INSERT INTO workspace_members VALUES (1, 1, 1), (2, 1, 1);
-- 20 фрагментов на версию, случайные векторы
INSERT INTO chunks (version_id, ordinal, section_title, chunk_text, embedding)
    SELECT v, o, 'Раздел ' || o, 'текст фрагмента ' || v || '/' || o,
           (SELECT array_agg(random()::real) FROM generate_series(1, 1024) WHERE v * o > 0)::vector(1024)
    FROM generate_series(1, 400) v, generate_series(1, 20) o;
ANALYZE chunks;
SELECT count(*) AS chunks FROM chunks;
\echo '--- размер таблицы и индекса'
SELECT pg_size_pretty(pg_relation_size('chunks')) AS table_size, pg_size_pretty(pg_relation_size('ix_chunks_embedding')) AS hnsw_size;
\set q_vec '(SELECT embedding FROM chunks WHERE chunk_id = 777)'
SET hnsw.ef_search = 100;
\echo '--- план и время: top-5 с проверкой доступа и статуса'
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY ON)
SELECT c.chunk_id, 1 - (c.embedding <=> :q_vec) AS score
FROM chunks c
JOIN document_versions v ON v.version_id = c.version_id AND v.status = 'PUBLISHED'
JOIN documents d ON d.document_id = v.document_id
WHERE d.workspace_id IN (SELECT m.workspace_id FROM workspace_members m WHERE m.user_id = 1)
ORDER BY c.embedding <=> :q_vec LIMIT 5;
\echo '--- повтор для оценки стабильного времени (10 запусков)'
DO $$
DECLARE t0 timestamptz; i int; q vector(1024);
BEGIN
  SELECT embedding INTO q FROM chunks WHERE chunk_id = 777;
  t0 := clock_timestamp();
  FOR i IN 1..10 LOOP
    PERFORM c.chunk_id FROM chunks c JOIN document_versions v ON v.version_id = c.version_id AND v.status = 'PUBLISHED'
      JOIN documents d ON d.document_id = v.document_id
      WHERE d.workspace_id IN (SELECT m.workspace_id FROM workspace_members m WHERE m.user_id = 1)
      ORDER BY c.embedding <=> q LIMIT 5;
  END LOOP;
  RAISE NOTICE 'среднее время запроса, мс: %', round((extract(epoch FROM clock_timestamp() - t0) * 100)::numeric, 1);
END $$;
