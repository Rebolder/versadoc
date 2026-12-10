package versadoc.service;

import com.fasterxml.jackson.databind.JsonNode;
import versadoc.Config;
import versadoc.algo.RagAnswer;
import versadoc.db.Db;
import versadoc.web.ApiException;
import versadoc.web.Http.Principal;
import versadoc.web.Json;

import java.time.LocalDate;
import java.util.*;

/** Администрирование: пространства, типы документов, параметры RAG, переиндексация, журнал аудита, отчёты. */
public final class AdminService {
    private static final int AUDIT_PAGE = 50;
    private final Db db;
    private final Config cfg;
    private final IndexWorker worker;

    public AdminService(Db db, Config cfg, IndexWorker worker) { this.db = db; this.cfg = cfg; this.worker = worker; }

    public List<Map<String, Object>> workspaces(Principal p) {
        return db.tx(c -> {
            if (Access.isAdmin(c, p.userId())) {
                return Db.list(c, "SELECT workspace_id, name, description FROM workspaces ORDER BY name", rs -> {
                    Map<String, Object> m = new LinkedHashMap<>(); m.put("workspaceId", rs.getLong(1)); m.put("name", rs.getString(2)); m.put("description", rs.getString(3)); return m; });
            }
            return Db.list(c, "SELECT w.workspace_id, w.name, w.description FROM workspaces w JOIN workspace_members m ON m.workspace_id = w.workspace_id JOIN roles r ON r.role_id = m.role_id WHERE m.user_id = ? AND r.code = 'admin' ORDER BY w.name", rs -> {
                Map<String, Object> m = new LinkedHashMap<>(); m.put("workspaceId", rs.getLong(1)); m.put("name", rs.getString(2)); m.put("description", rs.getString(3)); return m;
            }, p.userId());
        });
    }

    public Map<String, Object> createWorkspace(Principal p, JsonNode b) {
        String name = DocumentService.textField(b, "name", 1, 200);
        String desc = DocumentService.optText(b, "description", 500);
        return db.tx(c -> {
            if (Db.one(c, "SELECT 1 FROM workspaces WHERE lower(name) = lower(?)", rs -> 1, name) != null)
                throw ApiException.conflict("duplicate-name", "Название занято", "Рабочее пространство с таким названием уже существует");
            long id = Db.insertReturning(c, "INSERT INTO workspaces (name, description) VALUES (?, ?) RETURNING workspace_id", name, desc);
            if (!Access.isAdmin(c, p.userId())) {
                Db.update(c, "INSERT INTO workspace_members (workspace_id, user_id, role_id) SELECT ?, ?, role_id FROM roles WHERE code IN ('reader', 'author', 'admin')", id, p.userId());
            }
            Audit.log(c, p.userId(), "WORKSPACE_CREATED", "workspace", id, Map.of("name", name));
            Map<String, Object> m = new LinkedHashMap<>(); m.put("workspaceId", id); m.put("name", name); m.put("description", desc);
            return m;
        });
    }

    public List<Map<String, Object>> documentTypes() {
        return db.tx(c -> Db.list(c, "SELECT type_id, name, description FROM document_types ORDER BY name", rs -> {
            Map<String, Object> m = new LinkedHashMap<>(); m.put("typeId", rs.getInt(1)); m.put("name", rs.getString(2)); m.put("description", rs.getString(3)); return m; }));
    }

    public Map<String, Object> createDocumentType(Principal p, JsonNode b) {
        String name = DocumentService.textField(b, "name", 1, 100);
        String desc = DocumentService.optText(b, "description", 500);
        return db.tx(c -> {
            Access.requireAdmin(c, p.userId());
            if (Db.one(c, "SELECT 1 FROM document_types WHERE lower(name) = lower(?)", rs -> 1, name) != null)
                throw ApiException.conflict("duplicate-name", "Название занято", "Тип документа с таким названием уже существует");
            long id = Db.insertReturning(c, "INSERT INTO document_types (name, description) VALUES (?, ?) RETURNING type_id", name, desc);
            Audit.log(c, p.userId(), "DOCUMENT_TYPE_CREATED", "document_type", id, Map.of("name", name));
            Map<String, Object> m = new LinkedHashMap<>(); m.put("typeId", id); m.put("name", name); m.put("description", desc);
            return m;
        });
    }

    public Map<String, Object> ragSettings(Principal p) {
        db.tx(c -> { Access.requireAdmin(c, p.userId()); return null; });
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("embeddingModel", cfg.embeddingModel()); m.put("dimension", cfg.dimension()); m.put("chunkSize", cfg.chunkSize()); m.put("chunkOverlap", cfg.chunkOverlap());
        m.put("topK", cfg.topK()); m.put("minScore", cfg.minScore()); m.put("contextLimit", cfg.contextLimit()); m.put("questionLimit", RagAnswer.MAX_QUESTION);
        return m;
    }

    /** Создаёт задания индексации для всех версий, у которых есть фрагменты (включая замещённые); фрагменты не удаляются, обновляются только векторы. */
    public Map<String, Object> reindex(Principal p) {
        int n = db.tx(c -> {
            Access.requireAdmin(c, p.userId());
            int k = Db.update(c, "INSERT INTO index_jobs (version_id) SELECT DISTINCT ch.version_id FROM chunks ch WHERE NOT EXISTS "
                    + "(SELECT 1 FROM index_jobs j WHERE j.version_id = ch.version_id AND (j.status IN ('PENDING', 'RUNNING') OR (j.status = 'FAILED' AND j.attempts < 5)))");
            Audit.log(c, p.userId(), "REINDEX_STARTED", "index_job", null, Map.of("jobs", k));
            return k;
        });
        worker.wake();
        return Map.of("jobsCreated", n);
    }

    // ───── журнал аудита (запрос Q7) ─────
    public List<Map<String, Object>> audit(Principal p, Long userId, String entityType, int page) {
        return db.tx(c -> {
            Access.requireAdmin(c, p.userId());
            return Db.list(c, "SELECT a.created_at, COALESCE(u.full_name, 'система'), a.action, a.entity_type, a.entity_id, a.details::text FROM audit_log a LEFT JOIN users u ON u.user_id = a.user_id "
                    + "WHERE (?::bigint IS NULL OR a.user_id = ?) AND (?::text IS NULL OR a.entity_type = ?) ORDER BY a.created_at DESC, a.log_id DESC LIMIT ? OFFSET ?", rs -> {
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("createdAt", Json.ts(rs.getTimestamp(1))); m.put("actor", rs.getString(2)); m.put("action", rs.getString(3)); m.put("entityType", rs.getString(4));
                long id = rs.getLong(5); m.put("entityId", rs.wasNull() ? null : id);
                String d = rs.getString(6);
                m.put("details", d == null ? null : Json.parse(d.getBytes(java.nio.charset.StandardCharsets.UTF_8)));
                return m;
            }, userId, userId, entityType == null || entityType.isBlank() ? null : entityType, entityType == null || entityType.isBlank() ? null : entityType, AUDIT_PAGE, (long) page * AUDIT_PAGE);
        });
    }

    // ───── отчёты (запросы Q6, Q11, Q12) ─────
    private static void checkPeriod(LocalDate from, LocalDate to) {
        if (from == null || to == null) throw ApiException.badRequest("Укажите период: from и to").field("from", "Обязательный параметр").field("to", "Обязательный параметр");
        if (from.isAfter(to)) throw ApiException.badRequest("Начало периода позже его конца").field("from", "Не позже даты to");
    }

    public List<Map<String, Object>> activity(Principal p, LocalDate from, LocalDate to) {
        checkPeriod(from, to);
        return db.tx(c -> {
            Access.requireAdmin(c, p.userId());
            return Db.list(c, "SELECT w.name, u.full_name, COUNT(*), COUNT(*) FILTER (WHERE v.published_at IS NOT NULL) FROM document_versions v JOIN documents d ON d.document_id = v.document_id "
                    + "JOIN workspaces w ON w.workspace_id = d.workspace_id JOIN users u ON u.user_id = v.author_id WHERE v.created_at >= ?::date AND v.created_at < ?::date + 1 "
                    + "GROUP BY w.name, u.full_name ORDER BY w.name, COUNT(*) DESC", rs -> {
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("workspace", rs.getString(1)); m.put("author", rs.getString(2)); m.put("versionsSaved", rs.getInt(3)); m.put("versionsPublished", rs.getInt(4));
                return m;
            }, from, to);
        });
    }

    public Map<String, Object> summary(Principal p, LocalDate from, LocalDate to) {
        checkPeriod(from, to);
        return db.tx(c -> {
            Access.requireAdmin(c, p.userId());
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("versions", Db.list(c, "SELECT v.status, COUNT(*), COUNT(DISTINCT v.document_id) FROM document_versions v GROUP BY v.status ORDER BY v.status", rs -> {
                Map<String, Object> m = new LinkedHashMap<>(); m.put("status", rs.getString(1)); m.put("versions", rs.getInt(2)); m.put("documents", rs.getInt(3)); return m; }));
            out.put("assistant", Db.one(c, "SELECT COUNT(*) FILTER (WHERE m.role = 'user'), COUNT(*) FILTER (WHERE m.role = 'assistant'), COUNT(*) FILTER (WHERE m.role = 'assistant' AND m.is_refusal), "
                    + "ROUND(100.0 * COUNT(*) FILTER (WHERE m.role = 'assistant' AND m.is_refusal) / NULLIF(COUNT(*) FILTER (WHERE m.role = 'assistant'), 0), 1) "
                    + "FROM chat_messages m WHERE m.created_at >= ?::date AND m.created_at < ?::date + 1", rs -> {
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("questions", rs.getInt(1)); m.put("answers", rs.getInt(2)); m.put("refusals", rs.getInt(3));
                double pct = rs.getDouble(4); m.put("refusalPercent", rs.wasNull() ? null : pct);
                return m;
            }, from, to));
            return out;
        });
    }
}
