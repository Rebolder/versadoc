package versadoc.service;

import versadoc.db.Db;
import versadoc.web.Json;

import java.sql.Connection;
import java.sql.SQLException;
import java.util.Map;

/** Журнал аудита: запись значимых действий (только добавление; изменение и удаление запрещены триггером). */
public final class Audit {
    private Audit() {}

    public static void log(Connection c, Long userId, String action, String entityType, Long entityId, Map<String, Object> details) throws SQLException {
        String json = details == null ? null : new String(Json.write(details), java.nio.charset.StandardCharsets.UTF_8);
        Db.update(c, "INSERT INTO audit_log (user_id, action, entity_type, entity_id, details) VALUES (?, ?, ?, ?, ?::jsonb)", userId, action, entityType, entityId, json);
    }
}
