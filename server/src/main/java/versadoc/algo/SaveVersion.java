package versadoc.algo;

import java.util.List;
import java.util.Optional;

/** Алгоритм 1. Сохранение новой версии документа. */
public final class SaveVersion {
    public static final int MAX_ATTEMPTS = 3;

    public record Stored(long documentId, VersionNumber number, String contentText, String contentHash) {}
    public record Result(Stored version, List<SectionDiff.SectionChange> changes) {}

    /** Хранилище версий; insert возвращает false при нарушении уникальности (document_id, major, minor). */
    public interface Repository {
        Optional<Stored> findLast(long documentId);
        boolean insert(Stored v);
    }

    public static class ValidationException extends RuntimeException {
        public ValidationException(String m) { super(m); }
    }
    public static class NoChangesException extends RuntimeException {
        public NoChangesException() { super("Содержимое не изменилось: новая версия не создаётся"); }
    }
    public static class ConflictException extends RuntimeException {
        public ConflictException() { super("Номер версии занят параллельным сохранением; повторите действие"); }
    }

    private final Repository repo;

    public SaveVersion(Repository repo) { this.repo = repo; }

    public Result save(long documentId, String rawText, VersionNumber.ChangeKind kind) {
        String text = TextUtil.normalize(rawText);
        if (text.isEmpty()) throw new ValidationException("Текст версии пуст");
        String hash = TextUtil.sha256Hex(text);
        for (int attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
            Optional<Stored> last = repo.findLast(documentId);
            if (last.isPresent() && last.get().contentHash().equals(hash)) throw new NoChangesException();
            VersionNumber number = last.map(s -> s.number().next(kind)).orElse(VersionNumber.first());
            Stored v = new Stored(documentId, number, text, hash);
            if (repo.insert(v)) {
                List<SectionDiff.SectionChange> changes =
                        last.map(s -> SectionDiff.compare(s.contentText(), text)).orElse(List.of());
                return new Result(v, changes);
            }
        }
        throw new ConflictException();
    }
}
