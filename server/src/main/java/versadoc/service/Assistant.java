package versadoc.service;

import com.fasterxml.jackson.databind.JsonNode;
import versadoc.Config;
import versadoc.adapters.LlmClient;
import versadoc.algo.RagAnswer;
import versadoc.db.Db;
import versadoc.web.ApiException;
import versadoc.web.Http.Principal;
import versadoc.web.Json;

import java.sql.Connection;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;

/** Ассистент: ответ на вопрос по алгоритму 3 (RAG), история диалогов, оценка ответов, черновики текста. */
public final class Assistant {
    private static final String DRAFT_TASK = "Ты помощник автора внутренних документов. Подготовь черновик текста по просьбе автора, опираясь только на фрагменты из блока <context>. ";
    private static final long PROGRESS_TTL_MILLIS = 10 * 60 * 1000L;

    private final Db db;
    private final Config cfg;
    private final RagAnswer rag, draftRag;
    private final ConcurrentMap<String, ProgressState> progress = new ConcurrentHashMap<>();

    private record ProgressState(long userId, String phase, long updatedAt) {}

    public Assistant(Db db, LlmClient llm, Config cfg) {
        this.db = db; this.cfg = cfg;
        RagAnswer.Search search = this::nearest;
        this.rag = new RagAnswer(llm, search, llm, cfg.topK(), cfg.minScore(), cfg.contextLimit(), RagAnswer.DEFAULT_TASK);
        this.draftRag = new RagAnswer(llm, search, llm, cfg.topK(), cfg.minScore(), cfg.contextLimit(), DRAFT_TASK);
    }

    /** Запросы Q3 (актуальные версии) и Q4 (режим «на дату»): права и статус версий учитываются в самом запросе, до обращения к модели. */
    private List<RagAnswer.Hit> nearest(float[] vec, Set<Long> workspaces, LocalDate asOf, Long documentId, int k) {
        String lit = IndexWorker.literal(vec);
        long[] ws = workspaces.stream().mapToLong(Long::longValue).toArray();
        String versionCond = asOf == null ? "AND v.status = 'PUBLISHED' "
                : "AND v.published_at <= (?::date + 1) AND (v.replaced_at IS NULL OR v.replaced_at > (?::date + 1)) ";
        List<Object> params = new ArrayList<>();
        params.add(lit);
        if (asOf != null) { params.add(asOf); params.add(asOf); }
        params.add(ws); params.add(documentId); params.add(documentId); params.add(lit); params.add(k);
        return db.tx(c -> Db.list(c, "SELECT c.chunk_id, d.title, v.version_major || '.' || v.version_minor, c.section_title, c.chunk_text, 1 - (c.embedding <=> ?::vector) AS score "
                + "FROM chunks c JOIN document_versions v ON v.version_id = c.version_id " + versionCond
                + "JOIN documents d ON d.document_id = v.document_id WHERE d.workspace_id = ANY(?::bigint[]) "
                + "AND (?::bigint IS NULL OR d.document_id = ?) ORDER BY c.embedding <=> ?::vector LIMIT ?",
                rs -> new RagAnswer.Hit(rs.getLong(1), rs.getString(2), rs.getString(3), rs.getString(4) == null ? "(без раздела)" : rs.getString(4), rs.getString(5), rs.getDouble(6)),
                params.toArray()));
    }

    private void rateLimit(long userId) {
        boolean allowed = db.tx(c -> {
            Db.one(c, "SELECT pg_advisory_xact_lock(hashtextextended(?, 0))", rs -> null, "assistant:" + userId);
            Db.update(c, "DELETE FROM assistant_rate_events WHERE occurred_at <= now() - interval '1 minute'");
            long count = Db.one(c, "SELECT count(*) FROM assistant_rate_events WHERE user_id = ? AND occurred_at > now() - interval '1 minute'",
                    rs -> rs.getLong(1), userId);
            if (count >= cfg.assistantRatePerMinute()) return false;
            Db.update(c, "INSERT INTO assistant_rate_events (user_id) VALUES (?)", userId);
            return true;
        });
        if (!allowed)
            throw new ApiException(429, "rate-limit", "Слишком частые вопросы", "Допустимо не более " + cfg.assistantRatePerMinute() + " вопросов в минуту");
    }

    private static LocalDate optDate(JsonNode b, String f) {
        JsonNode v = b.get(f);
        if (v == null || v.isNull() || v.asText().isBlank()) return null;
        try { return LocalDate.parse(v.asText().strip()); }
        catch (java.time.format.DateTimeParseException e) { throw ApiException.badRequest("Поле " + f + ": формат даты ГГГГ-ММ-ДД").field(f, "Формат даты ГГГГ-ММ-ДД"); }
    }

    private static Long optLong(JsonNode b, String f) {
        JsonNode v = b.get(f);
        if (v == null || v.isNull()) return null;
        if (!v.isIntegralNumber()) throw ApiException.badRequest("Поле " + f + " должно быть числом").field(f, "Ожидается число");
        return v.asLong();
    }

    private static Map<String, Object> citation(int n, long chunkId, ResultRow r) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("n", n); m.put("documentId", r.documentId); m.put("document", r.title); m.put("version", r.version);
        m.put("section", r.section); m.put("score", r.score);
        m.put("excerpt", r.text.length() > 300 ? r.text.substring(0, 300) + "…" : r.text);
        return m;
    }

    private record ResultRow(long documentId, String title, String version, String section, double score, String text) {}

    private static ResultRow chunkRow(Connection c, long chunkId, double score) throws SQLException {
        return Db.one(c, "SELECT d.document_id, d.title, v.version_major || '.' || v.version_minor, c.section_title, c.chunk_text FROM chunks c JOIN document_versions v ON v.version_id = c.version_id "
                + "JOIN documents d ON d.document_id = v.document_id WHERE c.chunk_id = ?",
                rs -> new ResultRow(rs.getLong(1), rs.getString(2), rs.getString(3), rs.getString(4), score, rs.getString(5)), chunkId);
    }

    // ───── вопрос ─────
    public Map<String, Object> ask(Principal p, JsonNode b) { return ask(p, b, delta -> {}); }

    public Map<String, Object> ask(Principal p, JsonNode b, java.util.function.Consumer<String> onDelta) {
        JsonNode qn = b.get("question");
        if (qn == null || !qn.isTextual() || qn.asText().isBlank()) throw ApiException.badRequest("Введите вопрос").field("question", "Вопрос не может быть пустым");
        if (qn.asText().length() > RagAnswer.MAX_QUESTION) throw ApiException.badRequest("Вопрос не длиннее " + RagAnswer.MAX_QUESTION + " знаков").field("question", "Не более " + RagAnswer.MAX_QUESTION + " знаков");
        String progressId = progressId(b);
        updateProgress(progressId, p.userId(), "VALIDATING");
        Long sessionId = optLong(b, "sessionId"), workspaceId = optLong(b, "workspaceId"), documentId = optLong(b, "documentId");
        LocalDate asOf = optDate(b, "asOf");
        rateLimit(p.userId());

        // пространства определяются сервером по ролям пользователя до любых обращений к модели
        Set<Long> workspaces = db.tx(c -> {
            Set<Long> s = new HashSet<>();
            for (long w : Access.workspacesWith(c, p.userId(), Access.READER, Access.AUTHOR)) if (workspaceId == null || w == workspaceId) s.add(w);
            if (sessionId != null && Db.one(c, "SELECT 1 FROM chat_sessions WHERE session_id = ? AND user_id = ?", rs -> 1, sessionId, p.userId()) == null)
                throw ApiException.notFound("Диалог не найден");
            if (documentId != null) {
                Long documentWorkspace = Db.one(c, "SELECT workspace_id FROM documents WHERE document_id = ? AND workspace_id = ANY(?::bigint[])",
                        rs -> rs.getLong(1), documentId, s.stream().mapToLong(Long::longValue).toArray());
                if (documentWorkspace == null || (workspaceId != null && !documentWorkspace.equals(workspaceId)))
                    throw ApiException.notFound("Документ не найден или недоступен");
                return Set.of(documentWorkspace);
            }
            return s;
        });
        RagAnswer.Result res;
        try { res = rag.answer(qn.asText(), workspaces, asOf, documentId,
                phase -> updateProgress(progressId, p.userId(), phase.name()), onDelta); }
        catch (IllegalArgumentException e) { throw ApiException.badRequest(e.getMessage()).field("question", "Некорректный вопрос"); }

        Map<String, Object> response = db.tx(c -> {
            long sid = sessionId != null ? sessionId
                    : Db.insertReturning(c, "INSERT INTO chat_sessions (user_id, workspace_id, as_of_date) VALUES (?, ?, ?) RETURNING session_id", p.userId(), workspaceId, asOf);
            String q = qn.asText().replaceAll("[\\p{Cntrl}&&[^\\n]]", " ").strip();
            Db.update(c, "INSERT INTO chat_messages (session_id, role, content) VALUES (?, 'user', ?)", sid, q);
            boolean refusal = res.status() != RagAnswer.Status.ANSWER;
            long mid = Db.insertReturning(c, "INSERT INTO chat_messages (session_id, role, content, is_refusal) VALUES (?, 'assistant', ?, ?) RETURNING message_id", sid, res.text(), refusal);
            List<Map<String, Object>> cites = new ArrayList<>();
            int n = 1;
            for (RagAnswer.Hit h : res.sources()) {
                Db.update(c, "INSERT INTO citations (message_id, chunk_id, rank, score) VALUES (?, ?, ?, ?)", mid, h.chunkId(), n, (float) Math.max(-1, Math.min(1, h.score())));
                cites.add(citation(n, h.chunkId(), chunkRow(c, h.chunkId(), h.score())));
                n++;
            }
            Audit.log(c, p.userId(), "ASSISTANT_QUERY", "chat_message", mid, Map.of("status", res.status().name()));
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("messageId", mid); out.put("sessionId", sid); out.put("status", res.status().name()); out.put("text", res.text()); out.put("citations", cites);
            return out;
        });
        updateProgress(progressId, p.userId(), "COMPLETE");
        return response;
    }

    public Map<String, String> progress(Principal p, String rawProgressId) {
        String id = parseProgressId(rawProgressId);
        ProgressState state = progress.get(id);
        if (state != null && state.updatedAt() < System.currentTimeMillis() - PROGRESS_TTL_MILLIS) {
            progress.remove(id, state);
            state = null;
        }
        if (state == null) return Map.of("phase", "WAITING");
        if (state.userId() != p.userId()) throw ApiException.notFound("Этап обработки не найден");
        return Map.of("phase", state.phase());
    }

    private static String progressId(JsonNode body) {
        JsonNode value = body.get("progressId");
        if (value == null || value.isNull()) return null;
        if (!value.isTextual()) throw ApiException.badRequest("Некорректный идентификатор этапа обработки");
        return parseProgressId(value.asText());
    }

    private static String parseProgressId(String value) {
        if (value == null) throw ApiException.badRequest("Некорректный идентификатор этапа обработки");
        try {
            UUID id = UUID.fromString(value);
            if (!id.toString().equalsIgnoreCase(value)) throw new IllegalArgumentException();
            return id.toString();
        } catch (IllegalArgumentException e) {
            throw ApiException.badRequest("Некорректный идентификатор этапа обработки");
        }
    }

    private void updateProgress(String id, long userId, String phase) {
        if (id == null) return;
        if ("VALIDATING".equals(phase)) discardExpiredProgress();
        progress.put(id, new ProgressState(userId, phase, System.currentTimeMillis()));
    }

    private void discardExpiredProgress() {
        long cutoff = System.currentTimeMillis() - PROGRESS_TTL_MILLIS;
        progress.entrySet().removeIf(entry -> entry.getValue().updatedAt() < cutoff);
    }

    // ───── черновик текста (FR-22) ─────
    public Map<String, Object> draft(Principal p, JsonNode b) {
        long ws = DocumentService.longField(b, "workspaceId");
        String instruction = DocumentService.textField(b, "instruction", 1, RagAnswer.MAX_QUESTION);
        db.tx(c -> { Access.requireAuthor(Access.rolesIn(c, p.userId(), ws)); return null; });
        rateLimit(p.userId());
        RagAnswer.Result res = draftRag.answer(instruction, Set.of(ws), null);
        return db.tx(c -> {
            List<Map<String, Object>> cites = new ArrayList<>();
            int n = 1;
            for (RagAnswer.Hit h : res.sources()) cites.add(citation(n++, h.chunkId(), chunkRow(c, h.chunkId(), h.score())));
            Audit.log(c, p.userId(), "DRAFT_GENERATED", "workspace", ws, Map.of("status", res.status().name()));
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("status", res.status().name()); out.put("text", res.text()); out.put("citations", cites);
            return out;
        });
    }

    // ───── история ─────
    public List<Map<String, Object>> sessions(Principal p) {
        return db.tx(c -> Db.list(c, "SELECT s.session_id, s.created_at, (SELECT m.content FROM chat_messages m WHERE m.session_id = s.session_id AND m.role = 'user' ORDER BY m.message_id LIMIT 1) "
                + "FROM chat_sessions s WHERE s.user_id = ? ORDER BY s.created_at DESC, s.session_id DESC LIMIT 100", rs -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("sessionId", rs.getLong(1)); m.put("createdAt", Json.ts(rs.getTimestamp(2))); m.put("firstQuestion", rs.getString(3));
            return m;
        }, p.userId()));
    }

    public List<Map<String, Object>> messages(Principal p, long sessionId) {
        return db.tx(c -> {
            if (Db.one(c, "SELECT 1 FROM chat_sessions WHERE session_id = ? AND user_id = ?", rs -> 1, sessionId, p.userId()) == null) throw ApiException.notFound("Диалог не найден");
            List<Map<String, Object>> msgs = Db.list(c, "SELECT message_id, role, content, is_refusal, rating, created_at FROM chat_messages WHERE session_id = ? ORDER BY message_id", rs -> {
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("messageId", rs.getLong(1)); m.put("role", rs.getString(2)); m.put("content", rs.getString(3)); m.put("isRefusal", rs.getBoolean(4));
                int r = rs.getInt(5); m.put("rating", rs.wasNull() ? null : r); m.put("createdAt", Json.ts(rs.getTimestamp(6)));
                return m;
            }, sessionId);
            for (Map<String, Object> m : msgs) {
                // запрос Q5: источники ответа (документ, версия, раздел)
                m.put("citations", Db.list(c, "SELECT ci.rank, ci.chunk_id, ci.score, d.document_id, d.title, v.version_major || '.' || v.version_minor, ch.section_title, ch.chunk_text "
                        + "FROM citations ci JOIN chunks ch ON ch.chunk_id = ci.chunk_id JOIN document_versions v ON v.version_id = ch.version_id JOIN documents d ON d.document_id = v.document_id "
                        + "WHERE ci.message_id = ? ORDER BY ci.rank", rs -> citation(rs.getInt(1), rs.getLong(2),
                        new ResultRow(rs.getLong(4), rs.getString(5), rs.getString(6), rs.getString(7), rs.getDouble(3), rs.getString(8))), m.get("messageId")));
            }
            return msgs;
        });
    }

    public void rate(Principal p, long messageId, JsonNode b) {
        JsonNode v = b.get("value");
        if (v == null || !v.isIntegralNumber() || (v.asInt() != 1 && v.asInt() != -1)) throw ApiException.badRequest("Оценка: 1 или -1").field("value", "1 или -1");
        db.tx(c -> {
            int n = Db.update(c, "UPDATE chat_messages m SET rating = ? FROM chat_sessions s WHERE m.message_id = ? AND m.role = 'assistant' AND s.session_id = m.session_id AND s.user_id = ?", v.asInt(), messageId, p.userId());
            if (n == 0) throw ApiException.notFound("Сообщение не найдено");
            Audit.log(c, p.userId(), "ANSWER_RATED", "chat_message", messageId, Map.of("value", v.asInt()));
            return null;
        });
    }
}
