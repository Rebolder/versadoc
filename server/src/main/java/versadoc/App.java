package versadoc;

import com.fasterxml.jackson.databind.JsonNode;
import versadoc.adapters.FileStorage;
import versadoc.adapters.LlmClient;
import versadoc.adapters.MailSender;
import versadoc.adapters.TextExtractor;
import versadoc.db.Db;
import versadoc.db.Migrator;
import versadoc.service.*;
import versadoc.web.ApiException;
import versadoc.web.Http;
import versadoc.web.Http.Response;
import versadoc.web.Json;
import versadoc.web.Multipart;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/** Точка входа и сборка приложения: модульный монолит с портами и адаптерами; REST API версии 1 по адресу /api/v1. */
public final class App implements AutoCloseable {
    public final Config cfg;
    public final Db db;
    public final IndexWorker worker;
    public final Notifier notifier;
    public final FileStorage files;
    public final UserService users;
    private final Http http;
    private final ScheduledExecutorService scheduler = Executors.newSingleThreadScheduledExecutor(r -> { Thread t = new Thread(r, "maintenance"); t.setDaemon(true); return t; });
    public int port;

    public static void main(String[] args) throws Exception {
        App app = App.start(Config.fromEnvironment());
        Runtime.getRuntime().addShutdownHook(new Thread(app::close));
        System.out.println("VersaDoc запущен на порту " + app.port);
        Thread.currentThread().join();
    }

    public static App start(Config cfg) throws Exception {
        App a = new App(cfg);
        a.port = a.http.start(cfg.port());
        a.worker.start();
        return a;
    }

    private App(Config cfg) {
        this.cfg = cfg;
        this.db = new Db(cfg.dbUrl(), cfg.dbUser(), cfg.dbPassword(), cfg.dbPool());
        int applied = Migrator.migrate(db, cfg.migrationsDir());
        System.out.println("Применено миграций: " + applied);
        this.users = new UserService(db, cfg);
        if (users.bootstrapAdmin()) System.out.println("Создан администратор " + cfg.adminEmail());

        LlmClient llm = new LlmClient(cfg);
        this.files = new FileStorage(cfg.filesDir());
        this.worker = new IndexWorker(db, llm, cfg);
        this.notifier = new Notifier(db, MailSender.create(cfg), cfg);
        DocumentService docs = new DocumentService(db, files, new TextExtractor(), llm, notifier, worker);
        Assistant assistant = new Assistant(db, llm, cfg);
        AdminService admin = new AdminService(db, cfg, worker);

        this.http = new Http(users::authenticate, cfg.staticDir(), (cfg.maxUploadMb() + 1L) * 1024 * 1024);
        routes(http, cfg, users, docs, assistant, admin);

        scheduler.scheduleAtFixedRate(this::cleanOrphans, 1, 24 * 60, TimeUnit.MINUTES);       // ежедневная очистка «осиротевших» файлов
    }

    /** Файл без версии (сбой между записью файла и версии) удаляется ежедневным заданием. */
    public int cleanOrphans() {
        try {
            Set<String> ref = new java.util.HashSet<>(db.tx(c -> Db.list(c, "SELECT source_file_key FROM document_versions WHERE source_file_key IS NOT NULL", rs -> rs.getString(1))));
            return files.cleanOrphans(ref, Duration.ofHours(24));
        } catch (Exception e) { System.err.println("Очистка файлов: " + e.getMessage()); return 0; }
    }

    private static void routes(Http h, Config cfg, UserService users, DocumentService docs, Assistant as, AdminService admin) {
        String B = "";
        h.route("GET", "/health", false, c -> Map.of("status", "UP"));
        h.route("POST", "/auth/login", false, c -> users.login(c.json()));
        h.route("POST", "/auth/refresh", false, c -> users.refresh(c.json()));
        h.route("GET", "/me", true, c -> users.me(c.user));
        h.route("GET", "/document-types", true, c -> admin.documentTypes());

        h.route("GET", "/documents", true, c -> {
            String q = c.query.get("q");
            if (q != null && q.length() > 200) throw ApiException.badRequest("Строка поиска не длиннее 200 знаков").field("q", "Не более 200 знаков");
            return docs.list(c.user, c.queryLong("workspaceId"), c.queryLong("typeId"), q, c.queryDate("asOf"), c.queryInt("page", 0, 0, 1_000_000), c.queryInt("size", 20, 1, 100));
        });
        h.route("POST", "/documents", true, c -> Response.json(201, docs.create(c.user, c.json())));
        h.route("GET", "/documents/{documentId}", true, c -> docs.get(c.user, c.id("documentId")));
        h.route("GET", "/documents/{documentId}/versions", true, c -> docs.versions(c.user, c.id("documentId")));
        h.route("POST", "/documents/{documentId}/versions", true, c -> {
            long doc = c.id("documentId");
            DocumentService.Saved s;
            if (c.contentType != null && c.contentType.toLowerCase().startsWith("multipart/form-data")) {
                Multipart m = Multipart.parse(c.contentType, c.body);
                Multipart.FilePart f = m.files.get("file");
                if (f == null) throw ApiException.badRequest("Не передан файл").field("file", "Обязательное поле");
                if (f.data().length > cfg.maxUploadMb() * 1024L * 1024L) throw new ApiException(413, "too-large", "Файл слишком большой", "Размер файла не более " + cfg.maxUploadMb() + " МБ");
                s = docs.saveVersion(c.user, doc, m.fields.get("kind"), null, m.fields.get("changeNote"), null, f.filename(), f.data());
            } else {
                JsonNode b = c.json();
                JsonNode base = b.get("baseVersionId");
                Long baseId = base == null || base.isNull() ? null : base.asLong();
                String text = baseId != null ? null : DocumentService.rawText(b, "text");
                JsonNode kind = b.get("kind");
                s = docs.saveVersion(c.user, doc, kind == null ? null : kind.asText(), text, DocumentService.optText(b, "changeNote", 500), baseId, null, null);
            }
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("version", s.version()); out.put("changes", s.changes());
            return Response.json(201, out);
        });
        h.route("GET", "/versions/{versionId}", true, c -> docs.version(c.user, c.id("versionId")));
        h.route("DELETE", "/versions/{versionId}", true, c -> { docs.deleteDraft(c.user, c.id("versionId")); return null; });
        h.route("PUT", "/versions/{versionId}", true, c -> docs.updateDraft(c.user, c.id("versionId"), DocumentService.rawText(c.json(), "text")));
        h.route("POST", "/versions/{versionId}/publish", true, c -> docs.publish(c.user, c.id("versionId")));
        h.route("POST", "/versions/{versionId}/revert", true, c -> docs.revert(c.user, c.id("versionId")));
        h.route("GET", "/versions/{versionId}/file", true, c -> {
            DocumentService.FileData f = docs.file(c.user, c.id("versionId"));
            String enc = URLEncoder.encode(f.filename(), StandardCharsets.UTF_8).replace("+", "%20");
            return Response.bytes(f.contentType(), f.data(), Map.of("Content-Disposition", "attachment; filename=\"version\"; filename*=UTF-8''" + enc));
        });
        h.route("POST", "/versions/{versionId}/summary", true, c -> docs.summarize(c.user, c.id("versionId")));
        h.route("GET", "/versions/{fromId}/diff/{toId}", true, c -> docs.diff(c.user, c.id("fromId"), c.id("toId")));

        h.route("POST", "/assistant/questions", true, c -> as.ask(c.user, c.json()));
        h.route("POST", "/assistant/questions/stream", true, c -> {
            var body = c.json();
            return new Http.StreamingResponse("text/event-stream; charset=utf-8", Map.of("Cache-Control", "no-cache, no-transform", "X-Accel-Buffering", "no"), out -> {
                java.util.function.Consumer<String> delta = text -> {
                    try { out.write(("event: delta\ndata: " + Json.writeString(text) + "\n\n").getBytes(StandardCharsets.UTF_8)); out.flush(); }
                    catch (java.io.IOException e) { throw new java.io.UncheckedIOException(e); }
                };
                try {
                    Map<String, Object> result = as.ask(c.user, body, delta);
                    out.write(("event: final\ndata: " + new String(Json.write(result), StandardCharsets.UTF_8) + "\n\n").getBytes(StandardCharsets.UTF_8));
                } catch (ApiException e) {
                    Map<String, Object> problem = new LinkedHashMap<>();
                    problem.put("status", e.status); problem.put("title", e.title); problem.put("detail", e.getMessage()); problem.put("errors", e.errors);
                    out.write(("event: error\ndata: " + new String(Json.write(problem), StandardCharsets.UTF_8) + "\n\n").getBytes(StandardCharsets.UTF_8));
                } catch (java.io.UncheckedIOException e) { throw e; }
                catch (Exception e) {
                    Map<String, Object> problem = Map.of("status", 500, "title", "Внутренняя ошибка", "detail", "Поток ответа прерван");
                    out.write(("event: error\ndata: " + new String(Json.write(problem), StandardCharsets.UTF_8) + "\n\n").getBytes(StandardCharsets.UTF_8));
                }
                out.write("event: done\ndata: {}\n\n".getBytes(StandardCharsets.UTF_8)); out.flush();
            });
        });
        h.route("GET", "/assistant/questions/{progressId}/progress", true, c -> as.progress(c.user, c.params.get("progressId")));
        h.route("POST", "/assistant/drafts", true, c -> as.draft(c.user, c.json()));
        h.route("GET", "/assistant/sessions", true, c -> as.sessions(c.user));
        h.route("GET", "/assistant/sessions/{sessionId}/messages", true, c -> as.messages(c.user, c.id("sessionId")));
        h.route("PUT", "/assistant/messages/{messageId}/rating", true, c -> { as.rate(c.user, c.id("messageId"), c.json()); return null; });

        h.route("GET", "/admin/users", true, c -> users.list(c.user, c.query.get("q")));
        h.route("POST", "/admin/users", true, c -> Response.json(201, users.create(c.user, c.json())));
        h.route("PATCH", "/admin/users/{userId}", true, c -> users.update(c.user, c.id("userId"), c.json()));
        h.route("GET", "/admin/workspaces", true, c -> admin.workspaces(c.user));
        h.route("POST", "/admin/workspaces", true, c -> Response.json(201, admin.createWorkspace(c.user, c.json())));
        h.route("POST", "/admin/document-types", true, c -> Response.json(201, admin.createDocumentType(c.user, c.json())));
        h.route("PUT", "/admin/workspaces/{workspaceId}/members/{userId}", true, c -> { users.setRoles(c.user, c.id("workspaceId"), c.id("userId"), c.json()); return null; });
        h.route("GET", "/admin/rag", true, c -> admin.ragSettings(c.user));
        h.route("POST", "/admin/rag/reindex", true, c -> Response.json(202, admin.reindex(c.user)));
        h.route("GET", "/admin/audit", true, c -> admin.audit(c.user, c.queryLong("userId"), c.query.get("entityType"), c.queryInt("page", 0, 0, 1_000_000)));
        h.route("GET", "/admin/reports/activity", true, c -> admin.activity(c.user, c.queryDate("from"), c.queryDate("to")));
        h.route("GET", "/admin/reports/summary", true, c -> admin.summary(c.user, c.queryDate("from"), c.queryDate("to")));
    }

    @Override public void close() {
        scheduler.shutdownNow();
        worker.stop();
        http.stop();
        db.close();
    }
}
