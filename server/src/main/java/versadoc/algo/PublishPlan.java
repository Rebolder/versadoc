package versadoc.algo;

import java.util.List;
import java.util.OptionalLong;

/** Алгоритм 2 (часть 1). Планирование публикации: какая версия становится актуальной и какая заменяется. */
public final class PublishPlan {
    public enum Status { DRAFT, PUBLISHED, REPLACED }
    public record Version(long id, Status status) {}

    public static class InvalidTransitionException extends RuntimeException {
        public InvalidTransitionException(String m) { super(m); }
    }

    public final long publishId;
    public final OptionalLong replaceId;

    private PublishPlan(long publishId, OptionalLong replaceId) {
        this.publishId = publishId;
        this.replaceId = replaceId;
    }

    /**
     * Вызывается внутри транзакции после блокировки строк версий документа (SELECT ... FOR UPDATE).
     * Публиковать можно только черновик; предыдущая опубликованная версия (не более одной) заменяется.
     */
    public static PublishPlan plan(List<Version> versionsOfDocument, long versionId) {
        Version target = versionsOfDocument.stream().filter(v -> v.id() == versionId).findFirst()
                .orElseThrow(() -> new InvalidTransitionException("Версия не принадлежит документу"));
        if (target.status() != Status.DRAFT)
            throw new InvalidTransitionException("Опубликовать можно только черновик, статус версии: " + target.status());
        List<Version> published = versionsOfDocument.stream().filter(v -> v.status() == Status.PUBLISHED).toList();
        if (published.size() > 1) throw new IllegalStateException("Нарушена единственность актуальной версии");
        return new PublishPlan(versionId, published.isEmpty() ? OptionalLong.empty() : OptionalLong.of(published.get(0).id()));
    }
}
