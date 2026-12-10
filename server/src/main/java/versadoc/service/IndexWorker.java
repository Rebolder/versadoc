package versadoc.service;

import versadoc.Config;
import versadoc.adapters.LlmClient;
import versadoc.algo.Chunker;
import versadoc.algo.Indexer;
import versadoc.db.Db;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;

/**
 * Обработчик индексации (алгоритм 2, часть Б): забирает задания из таблицы index_jobs (SELECT ... FOR UPDATE SKIP LOCKED),
 * выполняет Indexer.run и сохраняет результат. Задание создаётся в транзакции публикации версии.
 */
public final class IndexWorker {
    private final Db db;
    private final Indexer indexer;
    private final long intervalSeconds;
    private final Semaphore signal = new Semaphore(0);
    private volatile boolean running;
    private Thread thread;

    public IndexWorker(Db db, LlmClient llm, Config cfg) {
        this.db = db;
        this.indexer = new Indexer(new Chunker(cfg.chunkSize(), cfg.chunkOverlap()), llm, new JdbcChunkStore(db), cfg.dimension());
        this.intervalSeconds = cfg.workerIntervalSeconds();
    }

    /** Хранилище фрагментов: каждая операция выполняется в одной транзакции. */
    static final class JdbcChunkStore implements Indexer.ChunkStore {
        private final Db db;
        JdbcChunkStore(Db db) { this.db = db; }

        public List<String> storedTexts(long versionId) {
            return db.tx(c -> Db.list(c, "SELECT chunk_text FROM chunks WHERE version_id = ? ORDER BY ordinal", rs -> rs.getString(1), versionId));
        }

        public void insertAll(long versionId, List<Chunker.Chunk> chunks, List<float[]> vectors) {
            db.tx(c -> {
                try (PreparedStatement ps = c.prepareStatement("INSERT INTO chunks (version_id, ordinal, section_title, chunk_text, embedding) VALUES (?, ?, ?, ?, ?::vector)")) {
                    for (int i = 0; i < chunks.size(); i++) {
                        ps.setLong(1, versionId); ps.setInt(2, chunks.get(i).ordinal()); ps.setString(3, chunks.get(i).sectionTitle());
                        ps.setString(4, chunks.get(i).text()); ps.setString(5, literal(vectors.get(i)));
                        ps.addBatch();
                    }
                    ps.executeBatch();
                }
                return null;
            });
        }

        public void replaceAll(long versionId, List<Chunker.Chunk> chunks, List<float[]> vectors) {
            db.tx(c -> {
                Db.update(c, "DELETE FROM chunks WHERE version_id = ?", versionId);
                try (PreparedStatement ps = c.prepareStatement("INSERT INTO chunks (version_id, ordinal, section_title, chunk_text, embedding) VALUES (?, ?, ?, ?, ?::vector)")) {
                    for (int i = 0; i < chunks.size(); i++) {
                        ps.setLong(1, versionId); ps.setInt(2, chunks.get(i).ordinal()); ps.setString(3, chunks.get(i).sectionTitle());
                        ps.setString(4, chunks.get(i).text()); ps.setString(5, literal(vectors.get(i)));
                        ps.addBatch();
                    }
                    ps.executeBatch();
                }
                return null;
            });
        }

        public void updateVectors(long versionId, List<float[]> vectors) {
            db.tx(c -> {
                try (PreparedStatement ps = c.prepareStatement("UPDATE chunks SET embedding = ?::vector WHERE version_id = ? AND ordinal = ?")) {
                    for (int i = 0; i < vectors.size(); i++) {
                        ps.setString(1, literal(vectors.get(i))); ps.setLong(2, versionId); ps.setInt(3, i + 1);
                        ps.addBatch();
                    }
                    ps.executeBatch();
                }
                return null;
            });
        }
    }

    /** Текстовое представление вектора для pgvector: [x1,x2,...]. */
    public static String literal(float[] v) {
        StringBuilder sb = new StringBuilder(v.length * 9).append('[');
        for (int i = 0; i < v.length; i++) { if (i > 0) sb.append(','); sb.append(v[i]); }
        return sb.append(']').toString();
    }

    private record Claimed(long jobId, long versionId, int attempts, String text) {}

    /** Возвращает в очередь зависшие задания и захватывает следующее (запрос Q9). */
    private Claimed claim() {
        return db.tx(c -> {
            Db.update(c, "UPDATE index_jobs SET status = 'FAILED', error_text = 'Превышено время выполнения', next_attempt_at = now() WHERE status = 'RUNNING' AND next_attempt_at <= now()");
            return Db.one(c, "WITH next AS (SELECT j.job_id FROM index_jobs j WHERE j.status IN ('PENDING', 'FAILED') AND j.attempts < ? AND j.next_attempt_at <= now() "
                    + "ORDER BY j.next_attempt_at FOR UPDATE SKIP LOCKED LIMIT 1) "
                    + "UPDATE index_jobs j SET status = 'RUNNING', attempts = j.attempts + 1, next_attempt_at = now() + interval '10 minutes' FROM next WHERE j.job_id = next.job_id "
                    + "RETURNING j.job_id, j.version_id, j.attempts, (SELECT content_text FROM document_versions WHERE version_id = j.version_id)",
                    rs -> new Claimed(rs.getLong(1), rs.getLong(2), rs.getInt(3), rs.getString(4)), Indexer.MAX_ATTEMPTS);
        });
    }

    /** Выполняет все готовые задания; возвращает их число. */
    public int processAll() {
        int n = 0;
        Claimed cl;
        while ((cl = claim()) != null) {
            Indexer.Job job = new Indexer.Job(cl.versionId);
            job.attempts = cl.attempts - 1;                    // попытка уже учтена при захвате; Indexer.run увеличит счётчик
            Instant now = Instant.now();
            try {
                indexer.run(job, cl.text, now);
            } catch (RuntimeException e) {                     // непредвиденная ошибка: задание не теряется
                job.status = Indexer.JobStatus.FAILED;
                job.error = "Внутренняя ошибка: " + e.getClass().getSimpleName();
                job.nextAttemptAt = now.plus(Indexer.backoff(job.attempts));
            }
            final Claimed c0 = cl;
            db.tx(c -> {
                Db.update(c, "UPDATE index_jobs SET status = ?, attempts = ?, error_text = ?, next_attempt_at = ?, finished_at = CASE WHEN ? = 'DONE' THEN now() END WHERE job_id = ?",
                        job.status.name(), job.attempts, job.error, java.sql.Timestamp.from(job.nextAttemptAt), job.status.name(), c0.jobId);
                Map<String, Object> det = new LinkedHashMap<>();
                det.put("attempt", job.attempts);
                if (job.error != null) det.put("error", job.error);
                Audit.log(c, null, job.status == Indexer.JobStatus.DONE ? "INDEX_DONE" : "INDEX_FAILED", "document_version", c0.versionId, det);
                return null;
            });
            n++;
        }
        return n;
    }

    public void wake() { signal.release(); }

    public void start() {
        running = true;
        thread = new Thread(() -> {
            while (running) {
                try { processAll(); } catch (Exception e) { System.err.println("Ошибка обработчика индексации: " + e.getMessage()); }
                try { signal.tryAcquire(intervalSeconds, TimeUnit.SECONDS); signal.drainPermits(); } catch (InterruptedException e) { return; }
            }
        }, "index-worker");
        thread.setDaemon(true);
        thread.start();
    }

    public void stop() { running = false; if (thread != null) thread.interrupt(); }
}
