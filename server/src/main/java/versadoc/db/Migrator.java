package versadoc.db;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/** Применение версионируемых сценариев миграции (V1__*.sql, V2__*.sql ...) при запуске; применённые версии записываются в schema_migrations. */
public final class Migrator {
    private Migrator() {}

    public static int migrate(Db db, Path dir) {
        List<Path> files;
        try (Stream<Path> s = Files.list(dir)) {
            files = s.filter(p -> p.getFileName().toString().matches("V\\d+__.*\\.sql"))
                     .sorted(java.util.Comparator.comparingInt(p -> Integer.parseInt(p.getFileName().toString().substring(1, p.getFileName().toString().indexOf("__")))))
                     .toList();
        } catch (IOException e) { throw new IllegalStateException("Каталог миграций недоступен: " + dir, e); }

        return db.tx(c -> {
            Db.update(c, "CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())");
            Set<Integer> done = Db.list(c, "SELECT version FROM schema_migrations", rs -> rs.getInt(1)).stream().collect(Collectors.toSet());
            int applied = 0;
            for (Path f : files) {
                String name = f.getFileName().toString();
                int v = Integer.parseInt(name.substring(1, name.indexOf("__")));
                if (done.contains(v)) continue;
                String sql = Files.readString(f, StandardCharsets.UTF_8);
                try (var st = c.createStatement()) { st.execute(sql); }
                Db.update(c, "INSERT INTO schema_migrations (version, name) VALUES (?, ?)", v, name);
                applied++;
            }
            return applied;
        });
    }
}
