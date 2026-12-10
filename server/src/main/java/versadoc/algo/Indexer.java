package versadoc.algo;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

/** Алгоритм 2 (часть Б). Индексация версии: фрагменты → векторы → запись; учёт попыток, повторов и срока выполнения задания. */
public final class Indexer {
    public static final int BATCH = 16;
    public static final int MAX_ATTEMPTS = 5;
    /** Срок выполнения одной попытки: по его истечении задание в статусе RUNNING считается зависшим. */
    public static final Duration LEASE = Duration.ofMinutes(10);

    public interface EmbeddingClient { List<float[]> embed(List<String> texts) throws LlmException; }

    /** Хранилище фрагментов. Заменять существующие фрагменты разрешено только для редактируемых черновиков. */
    public interface ChunkStore {
        /** Тексты уже записанных фрагментов версии в порядке номеров; пусто, если версия ещё не индексировалась. */
        List<String> storedTexts(long versionId);
        /** Первая индексация: запись фрагментов вместе с векторами (одна транзакция). */
        void insertAll(long versionId, List<Chunker.Chunk> chunks, List<float[]> vectors);
        /** Обновление текста черновика: замена фрагментов и векторов (одна транзакция). */
        void replaceAll(long versionId, List<Chunker.Chunk> chunks, List<float[]> vectors);
        /** Переиндексация (например, при смене модели): обновление векторов существующих фрагментов (одна транзакция). */
        void updateVectors(long versionId, List<float[]> vectors);
    }

    public static class LlmException extends Exception {
        public LlmException(String m) { super(m); }
    }

    public enum JobStatus { PENDING, RUNNING, DONE, FAILED }

    public static final class Job {
        public final long versionId;
        public JobStatus status = JobStatus.PENDING;
        public int attempts;
        public String error;
        /** Для PENDING и FAILED – срок следующей попытки; для RUNNING – срок окончания аренды. */
        public Instant nextAttemptAt = Instant.EPOCH;

        public Job(long versionId) { this.versionId = versionId; }
    }

    private final Chunker chunker;
    private final EmbeddingClient embeddings;
    private final ChunkStore store;
    private final int dimension;

    public Indexer(Chunker chunker, EmbeddingClient embeddings, ChunkStore store, int dimension) {
        this.chunker = chunker;
        this.embeddings = embeddings;
        this.store = store;
        this.dimension = dimension;
    }

    /** Задержка перед следующей попыткой: 30 с · 2^(n−1), то есть 30, 60, 120 и 240 с при пяти попытках. */
    public static Duration backoff(int attempts) {
        return Duration.ofSeconds(30L << Math.min(Math.max(0, attempts - 1), 20));
    }

    /** Возвращает в очередь зависшее задание: RUNNING, срок аренды которого истёк (обработчик остановился на полпути). */
    public static boolean releaseStale(Job job, Instant now) {
        if (job.status != JobStatus.RUNNING || job.nextAttemptAt.isAfter(now)) return false;
        job.status = JobStatus.FAILED;
        job.error = "Превышено время выполнения";
        job.nextAttemptAt = now;
        return true;
    }

    /** Выполняет одну попытку индексации; результат фиксируется в задаче. */
    public void run(Job job, String versionText, Instant now) {
        job.status = JobStatus.RUNNING;
        job.attempts++;
        job.nextAttemptAt = now.plus(LEASE);
        try {
            List<String> stored = store.storedTexts(job.versionId);
            List<Chunker.Chunk> chunks = chunker.split(versionText);
            List<String> currentTexts = chunks.stream().map(Chunker.Chunk::text).toList();
            boolean reindex = !stored.isEmpty() && stored.equals(currentTexts);
            boolean replace = !stored.isEmpty() && !reindex;
            List<String> texts = reindex ? stored : currentTexts;
            if (texts.isEmpty()) throw new LlmException("В версии нет текста для индексации");
            List<float[]> vectors = new ArrayList<>();
            for (int i = 0; i < texts.size(); i += BATCH) {
                List<String> part = texts.subList(i, Math.min(i + BATCH, texts.size()));
                List<float[]> v = embeddings.embed(part);
                if (v.size() != part.size()) throw new LlmException("Число векторов не совпадает с числом фрагментов");
                for (float[] x : v) if (x.length != dimension) throw new LlmException("Размерность вектора " + x.length + " вместо " + dimension);
                vectors.addAll(v);
            }
            if (reindex) store.updateVectors(job.versionId, vectors);
            else if (replace) store.replaceAll(job.versionId, chunks, vectors);
            else store.insertAll(job.versionId, chunks, vectors);
            job.status = JobStatus.DONE;
            job.error = null;
        } catch (LlmException e) {
            job.status = JobStatus.FAILED;
            job.error = e.getMessage();
            job.nextAttemptAt = now.plus(backoff(job.attempts));
        }
    }

    public static boolean canRetry(Job job, Instant now) {
        return (job.status == JobStatus.PENDING || job.status == JobStatus.FAILED)
                && job.attempts < MAX_ATTEMPTS && !job.nextAttemptAt.isAfter(now);
    }
}
