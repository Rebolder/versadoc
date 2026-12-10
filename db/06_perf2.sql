SET hnsw.ef_search = 100;
\echo '--- ANN без фильтров: используется HNSW'
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF) SELECT chunk_id FROM chunks ORDER BY embedding <=> (SELECT embedding FROM chunks WHERE chunk_id = 777) LIMIT 5;
DO $$
DECLARE t0 timestamptz; i int; q vector(1024); ex text[]; ap text[];
BEGIN
  SELECT embedding INTO q FROM chunks WHERE chunk_id = 777;
  t0 := clock_timestamp();
  FOR i IN 1..20 LOOP PERFORM chunk_id FROM chunks ORDER BY embedding <=> q LIMIT 5; END LOOP;
  RAISE NOTICE 'HNSW, среднее время, мс: %', round((extract(epoch FROM clock_timestamp() - t0) * 50)::numeric, 2);
  -- точность: совпадение с точным поиском (отключаем индекс) на 20 запросах
  DECLARE hit int := 0; tot int := 0; r record; exact bigint[]; approx bigint[];
  BEGIN
    FOR r IN SELECT chunk_id, embedding FROM chunks WHERE chunk_id % 400 = 7 LOOP
      SELECT array_agg(chunk_id) INTO approx FROM (SELECT chunk_id FROM chunks ORDER BY embedding <=> r.embedding LIMIT 10) s;
      SET LOCAL enable_indexscan = off;
      SELECT array_agg(chunk_id) INTO exact FROM (SELECT chunk_id FROM chunks ORDER BY embedding <=> r.embedding LIMIT 10) s;
      SET LOCAL enable_indexscan = on;
      hit := hit + (SELECT count(*) FROM unnest(approx) a WHERE a = ANY(exact)); tot := tot + 10;
    END LOOP;
    RAISE NOTICE 'recall@10 при ef_search=100: % из % (%)', hit, tot, round(100.0*hit/tot);
  END;
END $$;
