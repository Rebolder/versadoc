package versadoc.adapters;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.UUID;
import java.util.regex.Pattern;

/** Хранилище исходных файлов версий в каталоге вне каталога веб-сервера. Ключ формирует система; имя файла пользователя не используется. */
public final class FileStorage {
    private static final Pattern KEY = Pattern.compile("[0-9a-f\\-]{36}\\.(docx|pdf|txt|md)");
    private final Path dir;

    public FileStorage(Path dir) {
        this.dir = dir.toAbsolutePath().normalize();
        try { Files.createDirectories(this.dir); } catch (IOException e) { throw new UncheckedIOException(e); }
    }

    public String save(byte[] data, String extension) {
        String key = UUID.randomUUID() + "." + extension;
        try { Files.write(dir.resolve(key), data); } catch (IOException e) { throw new UncheckedIOException(e); }
        return key;
    }

    public byte[] open(String key) {
        if (!KEY.matcher(key).matches()) throw new IllegalArgumentException("Некорректный ключ файла");
        try { return Files.readAllBytes(dir.resolve(key)); } catch (IOException e) { throw new UncheckedIOException(e); }
    }

    /** Удаляет файл, для которого не удалось создать версию (файл без версии считается «осиротевшим»). */
    public void delete(String key) {
        if (!KEY.matcher(key).matches()) return;
        try { Files.deleteIfExists(dir.resolve(key)); } catch (IOException ignored) { /* будет удалён заданием очистки */ }
    }

    /** Удаляет файлы, на которые нет ссылок в версиях и которые старше заданного срока (ежедневное задание очистки). */
    public int cleanOrphans(java.util.Set<String> referenced, java.time.Duration olderThan) {
        int n = 0;
        try (var s = Files.list(dir)) {
            for (Path p : (Iterable<Path>) s::iterator) {
                String name = p.getFileName().toString();
                if (referenced.contains(name)) continue;
                if (Files.getLastModifiedTime(p).toInstant().isAfter(java.time.Instant.now().minus(olderThan))) continue;
                Files.deleteIfExists(p); n++;
            }
        } catch (IOException e) { throw new UncheckedIOException(e); }
        return n;
    }
}
