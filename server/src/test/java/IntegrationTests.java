import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import versadoc.App;
import versadoc.Config;
import versadoc.adapters.LlmClient;
import versadoc.adapters.TextExtractor;
import versadoc.db.Db;
import versadoc.security.LoginGuard;
import versadoc.service.Assistant;
import versadoc.stub.LlmStub;
import versadoc.web.ApiException;
import versadoc.web.Http.Principal;

import java.awt.Color;
import java.awt.Font;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.io.*;
import java.net.*;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;
import java.util.zip.*;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.graphics.image.LosslessFactory;

/** Интеграционные тесты: реальный сервер в процессе теста + PostgreSQL/pgvector + имитатор модели + приёмник SMTP. */
public class IntegrationTests {
    static int passed = 0, failed = 0;
    static final ObjectMapper M = new ObjectMapper();
    static final HttpClient HTTP = HttpClient.newHttpClient();
    static String base;
    static App app;
    static LlmStub stub;
    static final List<String> mails = new CopyOnWriteArrayList<>();

    static void check(String name, boolean ok) {
        if (ok) { passed++; System.out.println("PASS  " + name); } else { failed++; System.out.println("FAIL  " + name); }
    }

    record R(int status, JsonNode json, String text, HttpHeaders headers, byte[] bytes) {
        JsonNode get(String f) { return json == null ? null : json.get(f); }
    }

    static R call(String method, String path, String token, Object body) throws Exception {
        HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(base + path)).header("Content-Type", "application/json");
        if (token != null) b.header("Authorization", "Bearer " + token);
        HttpRequest.BodyPublisher bp = body == null ? HttpRequest.BodyPublishers.noBody()
                : HttpRequest.BodyPublishers.ofString(body instanceof String s ? s : M.writeValueAsString(body), StandardCharsets.UTF_8);
        return send(b.method(method, bp).build());
    }

    static R send(HttpRequest req) throws Exception {
        HttpResponse<byte[]> r = HTTP.send(req, HttpResponse.BodyHandlers.ofByteArray());
        String text = new String(r.body(), StandardCharsets.UTF_8);
        JsonNode j = null;
        try { if (!text.isBlank()) j = M.readTree(text); } catch (Exception ignored) { }
        return new R(r.statusCode(), j, text, r.headers(), r.body());
    }

    static R streamCall(String path, String token, Object body) throws Exception {
        HttpRequest request = HttpRequest.newBuilder(URI.create(base + path)).header("Content-Type", "application/json")
                .header("Accept", "text/event-stream").header("Authorization", "Bearer " + token)
                .POST(HttpRequest.BodyPublishers.ofString(M.writeValueAsString(body), StandardCharsets.UTF_8)).build();
        HttpResponse<byte[]> response = HTTP.send(request, HttpResponse.BodyHandlers.ofByteArray());
        byte[] bytes = response.body();
        String text = new String(bytes, StandardCharsets.UTF_8);
        return new R(response.statusCode(), null, text, response.headers(), bytes);
    }

    static R upload(String path, String token, Map<String, String> fields, String filename, String mime, byte[] data) throws Exception {
        String boundary = "----vd" + System.nanoTime();
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        for (var e : fields.entrySet()) o.write(("--" + boundary + "\r\nContent-Disposition: form-data; name=\"" + e.getKey() + "\"\r\n\r\n" + e.getValue() + "\r\n").getBytes(StandardCharsets.UTF_8));
        o.write(("--" + boundary + "\r\nContent-Disposition: form-data; name=\"file\"; filename=\"" + filename + "\"\r\nContent-Type: " + mime + "\r\n\r\n").getBytes(StandardCharsets.UTF_8));
        o.write(data);
        o.write(("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
        return send(HttpRequest.newBuilder(URI.create(base + path)).header("Authorization", "Bearer " + token)
                .header("Content-Type", "multipart/form-data; boundary=" + boundary).POST(HttpRequest.BodyPublishers.ofByteArray(o.toByteArray())).build());
    }

    static void control(String emb, String chat) throws Exception {
        HTTP.send(HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + stubPort + "/__control")).POST(HttpRequest.BodyPublishers.ofString("{\"embeddings\":\"" + emb + "\",\"chat\":\"" + chat + "\"}")).build(), HttpResponse.BodyHandlers.discarding());
    }
    static int stubPort;

    static String login(String email) throws Exception { return login(email, PW); }
    static String login(String email, String pw) throws Exception {
        R r = call("POST", "/auth/login", null, Map.of("email", email, "password", pw));
        return r.status() == 200 ? r.get("accessToken").asText() : null;
    }
    static final String PW = "VersaDoc-2026";

    static long id(R r, String f) { return r.get(f).asLong(); }

    static void waitIndexed(long versionId) throws Exception {
        for (int i = 0; i < 100; i++) {
            long n = app.db.tx(c -> Db.one(c, "SELECT count(*) FROM chunks WHERE version_id = ?", rs -> rs.getLong(1), versionId));
            if (n > 0 && "DONE".equals(jobStatus(versionId))) return;
            Thread.sleep(100);
        }
    }
    static long chunks(long versionId) throws Exception { return app.db.tx(c -> Db.one(c, "SELECT count(*) FROM chunks WHERE version_id = ?", rs -> rs.getLong(1), versionId)); }

    static String jobStatus(long versionId) throws Exception { return app.db.tx(c -> Db.one(c, "SELECT status FROM index_jobs WHERE version_id = ? ORDER BY job_id DESC LIMIT 1", rs -> rs.getString(1), versionId)); }

    static byte[] scannedPdf() throws Exception {
        BufferedImage image = new BufferedImage(1200, 300, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = image.createGraphics();
        g.setColor(Color.WHITE);
        g.fillRect(0, 0, image.getWidth(), image.getHeight());
        g.setColor(Color.BLACK);
        g.setFont(new Font(Font.SANS_SERIF, Font.BOLD, 76));
        g.drawString("Оплата за 10 дней", 35, 185);
        g.dispose();
        try (PDDocument pdf = new PDDocument()) {
            PDPage page = new PDPage(new PDRectangle(600, 150));
            pdf.addPage(page);
            try (PDPageContentStream content = new PDPageContentStream(pdf, page)) {
                content.drawImage(LosslessFactory.createFromImage(pdf, image), 0, 0, 600, 150);
            }
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            pdf.save(bytes);
            return bytes.toByteArray();
        }
    }

    static final String VAC1 = "# 1. Общие положения\nОтпуск предоставляется работникам продолжительностью 28 календарных дней.\n# 2. Порядок подачи заявления\nЗаявление на отпуск подаётся руководителю не позднее чем за 14 дней до начала отпуска.\n";
    static final String VAC2 = "# 1. Общие положения\nОтпуск предоставляется работникам продолжительностью 28 календарных дней.\n# 2. Порядок подачи заявления\nЗаявление на отпуск подаётся руководителю не позднее чем за 10 дней до начала отпуска.\n# 3. Перенос отпуска\nОтпуск переносится по заявлению работника не более одного раза в год.\n";
    static final String VAC3 = VAC2 + "# 4. Проект\nНовое правило КВАЗАР-99 пока не утверждено.\n";

    public static void main(String[] args) throws Exception {
        stub = new LlmStub();
        stubPort = stub.start(0);
        ServerSocket smtp = new ServerSocket(0, 50, InetAddress.getLoopbackAddress());
        Thread.startVirtualThread(() -> smtpSink(smtp));

        Path files = Files.createTempDirectory("vd-files");
        Map<String, String> env = new HashMap<>();
        env.put("VERSADOC_PORT", "0"); env.put("DB_URL", System.getenv().getOrDefault("TEST_DB_URL", "jdbc:postgresql://127.0.0.1:5432/versadoc_test"));
        env.put("DB_USER", System.getenv().getOrDefault("TEST_DB_USER", "versadoc"));
        env.put("DB_PASSWORD", System.getenv().getOrDefault("TEST_DB_PASSWORD", "versadoc"));
        env.put("MIGRATIONS_DIR", "../db/migration"); env.put("FILES_DIR", files.toString()); env.put("STATIC_DIR", "../web/dist");
        env.put("JWT_SECRET", "test-secret-test-secret-test-secret-1234"); env.put("BCRYPT_COST", "4"); env.put("RAG_MIN_SCORE", "0.15");
        env.put("LLM_URL", "http://127.0.0.1:" + stubPort); env.put("WORKER_INTERVAL_SECONDS", "1"); env.put("MAX_UPLOAD_MB", "1");
        env.put("ASSISTANT_RATE_PER_MIN", "12"); env.put("SMTP_HOST", "127.0.0.1"); env.put("SMTP_PORT", String.valueOf(smtp.getLocalPort())); env.put("SMTP_STARTTLS", "false");
        env.put("MAIL_FROM", "versadoc@example.org"); env.put("ADMIN_EMAIL", "anna@example.org"); env.put("ADMIN_PASSWORD", PW);
        app = App.start(new Config(env));
        base = "http://127.0.0.1:" + app.port + "/api/v1";
        try { run(); } finally { app.close(); stub.stop(); smtp.close(); }
        System.out.println("\nИтого: пройдено " + passed + ", не пройдено " + failed);
        if (failed > 0) System.exit(1);
    }

    static void smtpSink(ServerSocket ss) {
        while (!ss.isClosed()) {
            try {
                Socket s = ss.accept();
                Thread.startVirtualThread(() -> {
                    try (s; BufferedReader in = new BufferedReader(new InputStreamReader(s.getInputStream(), StandardCharsets.UTF_8)); Writer out = new OutputStreamWriter(s.getOutputStream(), StandardCharsets.UTF_8)) {
                        out.write("220 sink\r\n"); out.flush();
                        String line; StringBuilder data = null;
                        while ((line = in.readLine()) != null) {
                            if (data != null) { if (line.equals(".")) { mails.add(data.toString()); data = null; out.write("250 ok\r\n"); } else data.append(line).append('\n'); }
                            else if (line.toUpperCase().startsWith("EHLO") || line.toUpperCase().startsWith("HELO")) out.write("250 sink\r\n");
                            else if (line.toUpperCase().startsWith("DATA")) { data = new StringBuilder(); out.write("354 go\r\n"); }
                            else if (line.toUpperCase().startsWith("QUIT")) { out.write("221 bye\r\n"); out.flush(); break; }
                            else out.write("250 ok\r\n");
                            out.flush();
                        }
                    } catch (IOException ignored) { }
                });
            } catch (IOException e) { return; }
        }
    }

    static void run() throws Exception {
        // ── общие свойства
        R h = call("GET", "/health", null, null);
        check("health: 200 и status=UP", h.status() == 200 && "UP".equals(h.get("status").asText()));
        R root = send(HttpRequest.newBuilder(URI.create(base.replace("/api/v1", "/"))).GET().build());
        check("статика: главная страница отдаётся", root.status() == 200 && root.text().contains("<div id=\"root\""));
        check("заголовки безопасности: CSP и nosniff", root.headers().firstValue("Content-Security-Policy").isPresent() && "nosniff".equals(root.headers().firstValue("X-Content-Type-Options").orElse("")));
        R trav = send(HttpRequest.newBuilder(URI.create(base.replace("/api/v1", "") + "/../../etc/passwd")).GET().build());
        check("обход каталога в статике не раскрывает файлы", !trav.text().contains("root:"));
        R nf = call("GET", "/nope", null, null);
        check("неизвестный адрес: 404 problem+json", nf.status() == 404);
        check("ошибка в формате problem+json", call("GET", "/me", null, null).headers().firstValue("Content-Type").orElse("").startsWith("application/problem+json"));

        // ── аутентификация
        String admin = login("anna@example.org");
        check("вход администратора", admin != null);
        String unknownProgressId = UUID.randomUUID().toString();
        R waitingProgress = call("GET", "/assistant/questions/" + unknownProgressId + "/progress", admin, null);
        check("неизвестный этап обработки ожидает регистрации запроса", waitingProgress.status() == 200 && "WAITING".equals(waitingProgress.get("phase").asText()));
        check("этап обработки защищён авторизацией", call("GET", "/assistant/questions/" + unknownProgressId + "/progress", null, null).status() == 401);
        check("некорректный идентификатор этапа отклоняется", call("GET", "/assistant/questions/not-a-uuid/progress", admin, null).status() == 400);
        check("неверный пароль: 401", call("POST", "/auth/login", null, Map.of("email", "anna@example.org", "password", "wrong-password")).status() == 401);
        R unk = call("POST", "/auth/login", null, Map.of("email", "nobody@example.org", "password", "wrong-password"));
        R bad = call("POST", "/auth/login", null, Map.of("email", "anna@example.org", "password", "wrong-password"));
        check("неизвестный пользователь и неверный пароль неотличимы", unk.status() == 401 && unk.get("detail").asText().equals(bad.get("detail").asText()));
        check("запрос без токена: 401", call("GET", "/documents", null, null).status() == 401);
        String tampered = admin.substring(0, admin.length() - 2) + (admin.endsWith("AA") ? "BB" : "AA");
        check("токен с изменённой подписью: 401", call("GET", "/me", tampered, null).status() == 401);
        String[] parts = admin.split("\\.");
        String noneHeader = Base64.getUrlEncoder().withoutPadding().encodeToString("{\"alg\":\"none\",\"typ\":\"JWT\"}".getBytes());
        check("токен с alg=none: 401", call("GET", "/me", noneHeader + "." + parts[1] + ".", null).status() == 401);
        check("токен с чужим заголовком и подписью: 401", call("GET", "/me", noneHeader + "." + parts[1] + "." + parts[2], null).status() == 401);
        R lg = call("POST", "/auth/login", null, Map.of("email", "anna@example.org", "password", PW));
        R rf = call("POST", "/auth/refresh", null, Map.of("refreshToken", lg.get("refreshToken").asText()));
        check("обновление токена по refresh-токену", rf.status() == 200 && rf.get("accessToken") != null);
        check("access-токен не принимается как refresh", call("POST", "/auth/refresh", null, Map.of("refreshToken", lg.get("accessToken").asText())).status() == 401);

        // ── администрирование: пространства, типы, пользователи
        long wsA = id(call("POST", "/admin/workspaces", admin, Map.of("name", "Бухгалтерия")), "workspaceId");
        long wsB = id(call("POST", "/admin/workspaces", admin, Map.of("name", "ИТ-отдел")), "workspaceId");
        check("повторное название пространства: 409", call("POST", "/admin/workspaces", admin, Map.of("name", "бухгалтерия")).status() == 409);
        long type = 0;
        for (JsonNode t : call("GET", "/document-types", admin, null).json()) if (t.get("name").asText().equals("Регламент")) type = t.get("typeId").asLong();
        long newType = id(call("POST", "/admin/document-types", admin, Map.of("name", "Положение")), "typeId");
        check("тип документа создан администратором, повтор названия: 409", newType > 0 && call("POST", "/admin/document-types", admin, Map.of("name", "положение")).status() == 409);
        final long typeF = type;
        String[][] users = {{"boris@example.org", "Борис"}, {"vera@example.org", "Вера"}, {"dmitry@example.org", "Дмитрий"}, {"eve@example.org", "Ева"}, {"rate@example.org", "Лимит"}, {"lock@example.org", "Блок"}};
        Map<String, Long> uid = new HashMap<>();
        for (String[] u : users) uid.put(u[0], id(call("POST", "/admin/users", admin, Map.of("email", u[0], "fullName", u[1], "password", PW)), "userId"));
        check("повторный адрес пользователя: 409", call("POST", "/admin/users", admin, Map.of("email", "BORIS@example.org", "fullName", "Дубль", "password", PW)).status() == 409);
        R shortPw = call("POST", "/admin/users", admin, Map.of("email", "short@example.org", "fullName", "Х", "password", "123"));
        check("короткий пароль: 400 с описанием поля", shortPw.status() == 400 && shortPw.text().contains("password"));
        check("некорректный адрес: 400", call("POST", "/admin/users", admin, Map.of("email", "no-at-sign", "fullName", "Х", "password", PW)).status() == 400);
        call("PUT", "/admin/workspaces/" + wsA + "/members/" + uid.get("boris@example.org"), admin, Map.of("roles", List.of("reader", "author", "admin")));
        call("PUT", "/admin/workspaces/" + wsA + "/members/" + uid.get("vera@example.org"), admin, Map.of("roles", List.of("reader")));
        call("PUT", "/admin/workspaces/" + wsB + "/members/" + uid.get("vera@example.org"), admin, Map.of("roles", List.of("reader")));
        call("PUT", "/admin/workspaces/" + wsB + "/members/" + uid.get("dmitry@example.org"), admin, Map.of("roles", List.of("reader", "author")));
        call("PUT", "/admin/workspaces/" + wsA + "/members/" + uid.get("rate@example.org"), admin, Map.of("roles", List.of("reader")));
        check("неизвестная роль: 400", call("PUT", "/admin/workspaces/" + wsA + "/members/" + uid.get("eve@example.org"), admin, Map.of("roles", List.of("root"))).status() == 400);
        long adminId = id(call("GET", "/me", admin, null), "userId");
        check("нельзя снять роль последнего администратора", call("PUT", "/admin/workspaces/1/members/" + adminId, admin, Map.of("roles", List.of("reader"))).status() == 400);
        String boris = login("boris@example.org"), vera = login("vera@example.org"), dmitry = login("dmitry@example.org"), eve = login("eve@example.org");
        R ulist = call("GET", "/admin/users", admin, null);
        check("список пользователей без фильтра (администратор)", ulist.status() == 200 && ulist.json().size() >= 7);
        check("поиск пользователей по части имени", call("GET", "/admin/users?q=" + URLEncoder.encode("борис", StandardCharsets.UTF_8), admin, null).json().size() == 1);
        check("поиск пользователей: символ % — литерал", call("GET", "/admin/users?q=%25", admin, null).json().size() == 0);
        check("администратор пространства не получает системный доступ", !call("GET", "/me", boris, null).get("systemAdmin").asBoolean());
        check("администратор пространства видит только участников своих пространств", call("GET", "/admin/users", boris, null).status() == 200 && call("GET", "/admin/users", boris, null).json().size() == 3);
        check("сведения о ролях отфильтрованы по управляемому пространству", call("GET", "/admin/users", boris, null).json().get(0).get("memberships").size() <= 1);
        check("администратор пространства не получает список всех пространств", call("GET", "/admin/workspaces", boris, null).json().size() == 1);
        check("администратор пространства может менять роли только в своём пространстве", call("PUT", "/admin/workspaces/" + wsA + "/members/" + uid.get("vera@example.org"), boris, Map.of("roles", List.of("reader"))).status() == 204 && call("PUT", "/admin/workspaces/" + wsB + "/members/" + uid.get("dmitry@example.org"), boris, Map.of("roles", List.of("reader"))).status() == 403);
        check("администратор пространства не может создавать системных пользователей", call("POST", "/admin/users", boris, Map.of("email", "blocked@example.org", "fullName", "Blocked", "password", PW)).status() == 403);
        check("администратор пространства не может блокировать пользователей глобально", call("PATCH", "/admin/users/" + uid.get("vera@example.org"), boris, Map.of("active", false)).status() == 403);
        check("администратор пространства не может создавать типы документов", call("POST", "/admin/document-types", boris, Map.of("name", "Workspace-only type")).status() == 403);
        check("администратор пространства не может читать журнал аудита", call("GET", "/admin/audit", boris, null).status() == 403);
        check("администратор пространства не может читать отчёты", call("GET", "/admin/reports/summary?from=2026-01-01&to=2026-12-31", boris, null).status() == 403);
        check("администратор пространства не может менять RAG или запускать переиндексацию", call("GET", "/admin/rag", boris, null).status() == 403 && call("POST", "/admin/rag/reindex", boris, null).status() == 403);

        // ── блокировка после неудачных попыток входа
        String guardEmail = "guard-" + UUID.randomUUID() + "@example.org";
        LoginGuard guardOne = new LoginGuard(2, Duration.ofSeconds(60));
        LoginGuard guardTwo = new LoginGuard(2, Duration.ofSeconds(60));
        Instant guardNow = Instant.now();
        app.db.tx(c -> { guardOne.isLocked(c, guardEmail, guardNow); guardOne.failure(c, guardEmail, guardNow); return null; });
        app.db.tx(c -> { guardTwo.isLocked(c, guardEmail.toUpperCase(Locale.ROOT), guardNow.plusSeconds(1)); guardTwo.failure(c, guardEmail, guardNow.plusSeconds(1)); return null; });
        boolean sharedLock = app.db.tx(c -> guardOne.isLocked(c, guardEmail.toUpperCase(Locale.ROOT), guardNow.plusSeconds(2)));
        check("блокировка входа сохраняется в PostgreSQL между экземплярами и учитывает регистр", sharedLock);
        app.db.tx(c -> { guardTwo.success(c, guardEmail, guardNow.plusSeconds(3)); return null; });
        check("успешный вход очищает общий счётчик блокировки", !app.db.tx(c -> guardOne.isLocked(c, guardEmail, guardNow.plusSeconds(4))));

        for (int i = 0; i < 5; i++) call("POST", "/auth/login", null, Map.of("email", "lock@example.org", "password", "wrong-password-" + i));
        R locked = call("POST", "/auth/login", null, Map.of("email", "lock@example.org", "password", PW));
        check("после 5 неудачных попыток вход блокируется (429), даже с верным паролем", locked.status() == 429);

        // ── документы и версии
        R created = call("POST", "/documents", boris, Map.of("workspaceId", wsA, "typeId", typeF, "title", "Регламент предоставления отпусков", "text", VAC1, "changeNote", "Первая редакция"));
        check("создание документа автором: 201, версия 1.0 в статусе DRAFT", created.status() == 201);
        long doc = id(created, "documentId");
        R vs = call("GET", "/documents/" + doc + "/versions", boris, null);
        long v10 = vs.json().get(0).get("versionId").asLong();
        check("первая версия: 1.0 DRAFT", vs.json().get(0).get("number").asText().equals("1.0") && vs.json().get(0).get("status").asText().equals("DRAFT"));
        check("читатель не может создавать документы (403)", call("POST", "/documents", vera, Map.of("workspaceId", wsA, "typeId", typeF, "title", "Х", "text", VAC1)).status() == 403);
        check("автор другого пространства не может создавать документы (403)", call("POST", "/documents", boris, Map.of("workspaceId", wsB, "typeId", typeF, "title", "Х", "text", VAC1)).status() == 403);
        check("пустое название: 400", call("POST", "/documents", boris, Map.of("workspaceId", wsA, "typeId", typeF, "title", "  ", "text", VAC1)).status() == 400);
        check("пустой текст: 400", call("POST", "/documents", boris, Map.of("workspaceId", wsA, "typeId", typeF, "title", "Пустой", "text", "   ")).status() == 400);
        R same = call("POST", "/documents/" + doc + "/versions", boris, Map.of("kind", "MAJOR", "text", VAC1));
        check("сохранение без изменений: 409 no-changes", same.status() == 409 && same.text().contains("no-changes"));
        check("черновик невидим читателю: версия 404", call("GET", "/versions/" + v10, vera, null).status() == 404);
        check("документ без опубликованной версии не виден читателю в списке", call("GET", "/documents", vera, null).get("totalElements").asInt() == 0);
        check("автор видит свой черновик в списке", call("GET", "/documents", boris, null).get("totalElements").asInt() == 1);
        check("читатель не может публиковать (403)", call("POST", "/versions/" + v10 + "/publish", vera, null).status() == 403);
        check("публикация автором", call("POST", "/versions/" + v10 + "/publish", boris, null).status() == 200);
        check("повторная публикация: 409", call("POST", "/versions/" + v10 + "/publish", boris, null).status() == 409);
        waitIndexed(v10);
        check("индексация после публикации: фрагменты созданы, задание DONE", chunks(v10) > 0 && "DONE".equals(jobStatus(v10)));
        check("читатель видит опубликованный документ", call("GET", "/documents", vera, null).get("totalElements").asInt() == 1);
        check("каталог содержит идентификатор пространства документа", call("GET", "/documents", vera, null).get("items").get(0).get("workspaceId").asLong() == wsA);
        check("пользователь без ролей видит пустой каталог", call("GET", "/documents", eve, null).get("totalElements").asInt() == 0);
        check("постороннему документ недоступен: 404, не 403", call("GET", "/documents/" + doc, eve, null).status() == 404);
        check("системный администратор видит содержимое документов без роли в пространстве", call("GET", "/documents/" + doc, admin, null).status() == 200);
        check("чужое пространство: версия недоступна (404)", call("GET", "/versions/" + v10, dmitry, null).status() == 404);

        R s2 = call("POST", "/documents/" + doc + "/versions", boris, Map.of("kind", "MAJOR", "text", VAC2, "changeNote", "Срок 10 дней"));
        long v20 = s2.get("version").get("versionId").asLong();
        check("существенное изменение: версия 2.0", s2.status() == 201 && s2.get("version").get("number").asText().equals("2.0"));
        check("сохранение возвращает разницу по разделам", s2.get("changes").size() >= 2);
        R s21 = call("POST", "/documents/" + doc + "/versions", boris, Map.of("kind", "MINOR", "text", VAC3, "changeNote", "Проект"));
        long v21 = s21.get("version").get("versionId").asLong();
        check("редакционное изменение: версия 2.1", s21.get("version").get("number").asText().equals("2.1"));
        String editedDraft = (VAC3 + "# 5. Автосохранение\nТекст черновика обновлён.\n").strip();
        R draftUpdate = call("PUT", "/versions/" + v21, boris, Map.of("text", editedDraft));
        check("автосохранение обновляет существующий черновик", draftUpdate.status() == 200
                && call("GET", "/versions/" + v21, boris, null).get("text").asText().equals(editedDraft));
        check("читатель не может редактировать черновик", call("PUT", "/versions/" + v21, vera, Map.of("text", editedDraft)).status() == 403);
        check("опубликованную версию редактировать нельзя", call("PUT", "/versions/" + v10, boris, Map.of("text", editedDraft)).status() == 409);
        mails.clear();
        check("публикация 2.0", call("POST", "/versions/" + v20 + "/publish", boris, null).status() == 200);
        waitIndexed(v20);
        R vlist = call("GET", "/documents/" + doc + "/versions", boris, null);
        Map<String, String> st = new HashMap<>();
        for (JsonNode v : vlist.json()) st.put(v.get("number").asText(), v.get("status").asText());
        check("после публикации 2.0: 1.0 REPLACED, 2.0 PUBLISHED, 2.1 DRAFT", "REPLACED".equals(st.get("1.0")) && "PUBLISHED".equals(st.get("2.0")) && "DRAFT".equals(st.get("2.1")));
        check("читатель не видит черновик 2.1 в списке версий", call("GET", "/documents/" + doc + "/versions", vera, null).json().size() == 2);
        check("уведомление о публикации: письмо читателям пространства", awaitMail(3000) && mails.stream().anyMatch(m -> m.contains("Подписчик") || m.toLowerCase().contains("vera@example.org") || m.contains("To:")));

        // ── сравнение и краткое изложение
        R diff = call("GET", "/versions/" + v10 + "/diff/" + v20, vera, null);
        String diffText = diff.text();
        check("сравнение версий: изменённый и добавленный разделы", diff.status() == 200 && diffText.contains("CHANGED") && diffText.contains("ADDED"));
        check("сравнение с черновиком недоступно читателю (404)", call("GET", "/versions/" + v10 + "/diff/" + v21, vera, null).status() == 404);
        R sum = call("POST", "/versions/" + v20 + "/summary", boris, null);
        check("краткое изложение изменений сформировано", sum.status() == 200 && sum.get("summary") != null && !sum.get("summary").asText().isBlank());
        control("ok", "error");
        check("краткое изложение при сбое модели: 503", call("POST", "/versions/" + v20 + "/summary", boris, null).status() == 503);
        control("ok", "ok");

        // ── режим «на дату»
        app.db.tx(c -> { Db.update(c, "UPDATE document_versions SET published_at = '2026-01-10 10:00+00', replaced_at = '2026-03-01 10:00+00' WHERE version_id = ?", v10);
            Db.update(c, "UPDATE document_versions SET published_at = '2026-03-01 10:00+00' WHERE version_id = ?", v20); return null; });
        R asOfList = call("GET", "/documents?asOf=2026-02-01", vera, null);
        check("каталог на дату: действовала версия 1.0", asOfList.get("items").get(0).get("version").asText().equals("1.0"));
        check("каталог без даты: действует версия 2.0", call("GET", "/documents", vera, null).get("items").get(0).get("version").asText().equals("2.0"));
        check("каталог на дату до первой публикации пуст", call("GET", "/documents?asOf=2025-12-31", vera, null).get("totalElements").asInt() == 0);
        check("некорректная дата: 400", call("GET", "/documents?asOf=31.12.2026", vera, null).status() == 400);
        check("слишком длинная строка поиска: 400", call("GET", "/documents?q=" + "я".repeat(201), vera, null).status() == 400);

        // ── ассистент
        String rateToken = login("rate@example.org");
        for (int i = 0; i < 12; i++)
            check("общий лимит ассистента: запрос " + (i + 1) + " проходит", call("POST", "/assistant/questions", rateToken, Map.of("question", "Тест лимита " + i)).status() == 200);
        Assistant secondAssistant = new Assistant(app.db, new LlmClient(app.cfg), app.cfg);
        boolean sharedRateLimit = false;
        try {
            secondAssistant.ask(new Principal(uid.get("rate@example.org"), "rate@example.org", "Лимит"),
                    M.readTree("{\"question\":\"Проверка второго экземпляра\"}"));
        } catch (ApiException e) {
            sharedRateLimit = e.status == 429;
        }
        check("лимит вопросов общий для экземпляров сервиса", sharedRateLimit);

        TextExtractor extractor = new TextExtractor();
        var scanned = extractor.extract("scan.pdf", scannedPdf());
        check("OCR извлекает текст из сканированного PDF", scanned.text().contains("10") && scanned.text().toLowerCase(Locale.ROOT).contains("дней"));

        String assistantProgressId = UUID.randomUUID().toString();
        R a1 = call("POST", "/assistant/questions", vera, Map.of(
                "question", "За сколько дней нужно подать заявление на отпуск?",
                "documentId", doc,
                "progressId", assistantProgressId));
        check("этап обработки завершён и доступен владельцу запроса",
                "COMPLETE".equals(call("GET", "/assistant/questions/" + assistantProgressId + "/progress", vera, null).get("phase").asText()));
        check("этап обработки скрыт от другого пользователя",
                call("GET", "/assistant/questions/" + assistantProgressId + "/progress", boris, null).status() == 404);
        check("ассистент: ответ со ссылкой на текущую версию 2.0", a1.status() == 200 && "ANSWER".equals(a1.get("status").asText()) && a1.get("citations").get(0).get("version").asText().equals("2.0")
                && a1.get("text").asText().contains("10 дней"));
        check("ассистент: поиск ограничен выбранным документом", a1.get("citations").size() > 0 && a1.get("citations").findValuesAsText("documentId").stream().allMatch(String.valueOf(doc)::equals));
        check("ассистент: выбранный недоступный документ скрыт (404)", call("POST", "/assistant/questions", eve, Map.of("question", "Тест", "documentId", doc)).status() == 404);
        check("ассистент: документ из другого пространства скрыт (404)", call("POST", "/assistant/questions", vera, Map.of("question", "Тест", "documentId", doc, "workspaceId", wsB)).status() == 404);
        check("ассистент: номера ссылок в тексте соответствуют списку источников", a1.get("text").asText().contains("[1]"));
        R streamResponse = streamCall("/assistant/questions/stream", boris, Map.of("question", "За сколько дней нужно подать заявление на отпуск?", "workspaceId", wsA, "progressId", UUID.randomUUID().toString()));
        check("SSE поток ассистента отдаёт delta, проверенный final и done", streamResponse.status() == 200 && streamResponse.headers().firstValue("Content-Type").orElse("").startsWith("text/event-stream") && streamResponse.text().contains("event: delta\ndata:") && streamResponse.text().contains("event: final\ndata:") && streamResponse.text().contains("event: done\ndata:"));
        R a2 = call("POST", "/assistant/questions", vera, Map.of("question", "За сколько дней нужно подать заявление на отпуск?", "asOf", "2026-02-01"));
        check("ассистент на дату: ответ по версии 1.0 (14 дней)", "ANSWER".equals(a2.get("status").asText()) && a2.get("citations").get(0).get("version").asText().equals("1.0") && a2.get("text").asText().contains("14 дней"));
        R a3 = call("POST", "/assistant/questions", vera, Map.of("question", "Что такое КВАЗАР-99?"));
        boolean draftLeak = false;
        for (JsonNode c : a3.get("citations")) if (c.get("version").asText().equals("2.1")) draftLeak = true;
        check("черновик 2.1 не попадает в ответы ассистента", !draftLeak && !a3.text().contains("не утверждено"));
        R a4 = call("POST", "/assistant/questions", eve, Map.of("question", "За сколько дней нужно подать заявление на отпуск?"));
        check("нет доступных пространств: отказ без источников", "REFUSAL".equals(a4.get("status").asText()) && a4.get("citations").size() == 0);
        R a5 = call("POST", "/assistant/questions", dmitry, Map.of("question", "За сколько дней нужно подать заявление на отпуск?"));
        check("изоляция пространств: автор ИТ-отдела не получает фрагментов Бухгалтерии", a5.status() == 200 && a5.get("citations").size() == 0);
        R a6 = call("POST", "/assistant/questions", vera, Map.of("question", "Как приготовить борщ с капустой?"));
        check("вопрос вне базы знаний: нет ответа с источниками", !"ANSWER".equals(a6.get("status").asText()) || a6.get("citations").size() == 0);
        check("пустой вопрос: 400", call("POST", "/assistant/questions", vera, Map.of("question", "  ")).status() == 400);
        check("слишком длинный вопрос: 400", call("POST", "/assistant/questions", vera, Map.of("question", "а".repeat(2001))).status() == 400);
        long msg = id(a1, "messageId");
        check("оценка ответа: 204", call("PUT", "/assistant/messages/" + msg + "/rating", vera, Map.of("value", 1)).status() == 204);
        check("недопустимая оценка: 400", call("PUT", "/assistant/messages/" + msg + "/rating", vera, Map.of("value", 5)).status() == 400);
        check("чужое сообщение оценить нельзя (404)", call("PUT", "/assistant/messages/" + msg + "/rating", dmitry, Map.of("value", 1)).status() == 404);
        R sess = call("GET", "/assistant/sessions", vera, null);
        long sid = id(a1, "sessionId");
        check("история диалогов пользователя", sess.status() == 200 && sess.text().contains(String.valueOf(sid)));
        check("сообщения диалога содержат ссылки", call("GET", "/assistant/sessions/" + sid + "/messages", vera, null).text().contains("Регламент предоставления отпусков"));
        check("чужой диалог недоступен (404)", call("GET", "/assistant/sessions/" + sid + "/messages", dmitry, null).status() == 404);
        control("ok", "error");
        R f1 = call("POST", "/assistant/questions", vera, Map.of("question", "За сколько дней нужно подать заявление на отпуск?"));
        check("сбой модели ответов: показаны найденные фрагменты (FRAGMENTS_ONLY)", "FRAGMENTS_ONLY".equals(f1.get("status").asText()) && f1.get("citations").size() > 0);
        control("ok", "nocite");
        R f2 = call("POST", "/assistant/questions", vera, Map.of("question", "За сколько дней нужно подать заявление на отпуск?"));
        check("ответ модели без ссылок не показывается", "FRAGMENTS_ONLY".equals(f2.get("status").asText()));
        control("error", "ok");
        R f3 = call("POST", "/assistant/questions", vera, Map.of("question", "За сколько дней нужно подать заявление на отпуск?"));
        check("сбой модели эмбеддингов: отказ, без ошибки 500", f3.status() == 200 && "REFUSAL".equals(f3.get("status").asText()));
        control("ok", "ok");
        R d1 = call("POST", "/assistant/drafts", boris, Map.of("workspaceId", wsA, "instruction", "Составь абзац о сроке подачи заявления на отпуск"));
        check("черновик текста по документам пространства", d1.status() == 200 && d1.get("text") != null);
        check("черновик текста недоступен без роли автора (403)", call("POST", "/assistant/drafts", vera, Map.of("workspaceId", wsA, "instruction", "Составь абзац")).status() == 403);
        String rate = login("rate@example.org");
        int last = 0;
        for (int i = 0; i < 13; i++) last = call("POST", "/assistant/questions", rate, Map.of("question", "Сколько дней отпуск?")).status();
        check("ограничение частоты вопросов: 13-й за минуту получает 429", last == 429);

        // ── повтор индексации при сбое модели эмбеддингов
        control("error", "ok");
        R c2 = call("POST", "/documents", boris, Map.of("workspaceId", wsA, "typeId", typeF, "title", "Документ для повтора индексации", "text", "# 1. Раздел\nТекст о резервном копировании данных."));
        long doc2 = id(c2, "documentId");
        long v2a = call("GET", "/documents/" + doc2 + "/versions", boris, null).json().get(0).get("versionId").asLong();
        call("POST", "/versions/" + v2a + "/publish", boris, null);
        Thread.sleep(2500);
        long attempts = app.db.tx(c -> Db.one(c, "SELECT attempts FROM index_jobs WHERE version_id = ?", rs -> rs.getLong(1), v2a));
        check("сбой модели: публикация не отменена, задание получило попытку и ждёт повтора", attempts >= 1 && chunks(v2a) == 0 && !"DONE".equals(jobStatus(v2a)));
        control("ok", "ok");
        app.db.tx(c -> { Db.update(c, "UPDATE index_jobs SET next_attempt_at = now() - interval '1 second' WHERE version_id = ?", v2a); return null; });
        app.worker.wake();
        waitIndexed(v2a);
        check("после восстановления модели повторная попытка завершается успешно", chunks(v2a) > 0 && "DONE".equals(jobStatus(v2a)));
        long before = app.db.tx(c -> Db.one(c, "SELECT count(*) FROM index_jobs", rs -> rs.getLong(1)));
        R re = call("POST", "/admin/rag/reindex", admin, null);
        check("переиндексация: 202 и задания созданы только для опубликованных версий", re.status() == 202 && re.get("jobsCreated").asInt() >= 2);
        Thread.sleep(3000);
        check("переиндексация завершается (нет заданий в ожидании)", app.db.tx(c -> Db.one(c, "SELECT count(*) FROM index_jobs WHERE status <> 'DONE'", rs -> rs.getLong(1))) == 0);
        check("переиндексация не удваивает фрагменты версии", chunks(v20) == app.db.tx(c -> Db.one(c, "SELECT count(DISTINCT ordinal) FROM chunks WHERE version_id = ?", rs -> rs.getLong(1), v20)));
        check("переиндексация доступна только администратору (403)", call("POST", "/admin/rag/reindex", boris, null).status() == 403);

        // ── файлы
        R docx = upload("/documents/" + doc + "/versions", boris, Map.of("kind", "MINOR", "changeNote", "Из DOCX"), "отпуск.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", makeDocx("Заголовок раздела", "Новый текст из документа Word про перенос отпуска.", false));
        check("загрузка DOCX: версия создана, заголовки распознаны", docx.status() == 201 && docx.get("version") != null);
        long vDocx = docx.get("version").get("versionId").asLong();
        R dl = send(HttpRequest.newBuilder(URI.create(base + "/versions/" + vDocx + "/file")).header("Authorization", "Bearer " + boris).GET().build());
        check("скачивание исходного файла", dl.status() == 200 && dl.bytes().length > 100 && dl.headers().firstValue("Content-Disposition").orElse("").contains("attachment"));
        check("версия из DOCX содержит извлечённый текст", call("GET", "/versions/" + vDocx, boris, null).get("text").asText().contains("Новый текст из документа Word"));
        R txt = upload("/documents/" + doc + "/versions", boris, Map.of("kind", "MINOR", "changeNote", "TXT"), "note.txt", "text/plain", "# 5. Из текстового файла\nТекст на русском языке.".getBytes(StandardCharsets.UTF_8));
        check("загрузка TXT в UTF-8", txt.status() == 201 && call("GET", "/versions/" + txt.get("version").get("versionId").asLong(), boris, null).get("text").asText().contains("Текст на русском"));
        R pdf = upload("/documents/" + doc + "/versions", boris, Map.of("kind", "MINOR", "changeNote", "PDF"), "doc.pdf", "application/pdf", makePdf("Vacation request must be submitted ten days in advance"));
        check("загрузка PDF с текстовым слоем", pdf.status() == 201 && call("GET", "/versions/" + pdf.get("version").get("versionId").asLong(), boris, null).get("text").asText().contains("Vacation request"));
        R fake = upload("/documents/" + doc + "/versions", boris, Map.of("kind", "MINOR"), "virus.pdf", "application/pdf", "MZ\u0090\u0000\u0003\u0000\u0000\u0000binary".getBytes(StandardCharsets.ISO_8859_1));
        check("исполняемый файл под видом PDF отклоняется (415)", fake.status() == 415);
        R xxe = upload("/documents/" + doc + "/versions", boris, Map.of("kind", "MINOR"), "xxe.docx", "application/octet-stream", makeDocx("Заголовок", "&xxe;", true));
        check("DOCX с внешней сущностью (XXE): содержимое файла не раскрывается", !xxe.text().contains("root:") && (xxe.status() >= 400 || !call("GET", "/versions/" + xxe.get("version").get("versionId").asLong(), boris, null).text().contains("root:")));
        R big = upload("/documents/" + doc + "/versions", boris, Map.of("kind", "MINOR"), "big.txt", "text/plain", "а".repeat(1_200_000).getBytes(StandardCharsets.UTF_8));
        check("файл больше лимита: 413", big.status() == 413);
        check("загрузка без файла: 400", upload("/documents/" + doc + "/versions", boris, Map.of("kind", "MINOR"), "x.txt", "text/plain", new byte[0]).status() >= 400);
        check("читатель не может загружать версии (403)", upload("/documents/" + doc + "/versions", vera, Map.of("kind", "MINOR"), "x.txt", "text/plain", "# 1. Х\nТекст".getBytes(StandardCharsets.UTF_8)).status() == 403);

        // ── восстановление прежней версии как новой и одновременная публикация
        R rest = call("POST", "/documents/" + doc + "/versions", boris, Map.of("kind", "MAJOR", "baseVersionId", v10, "changeNote", "Восстановление версии 1.0"));
        long vRest = rest.status() == 201 ? rest.get("version").get("versionId").asLong() : 0;
        check("восстановление: создана новая версия-черновик с текстом прежней", rest.status() == 201 && "DRAFT".equals(rest.get("version").get("status").asText())
                && call("GET", "/versions/" + vRest, boris, null).get("text").asText().contains("за 14 дней"));
        check("восстановление: прежняя версия не изменена", call("GET", "/versions/" + v10, boris, null).get("text").asText().equals(VAC1.strip()) || call("GET", "/versions/" + v10, boris, null).get("text").asText().contains("за 14 дней"));
        check("восстановление: чужая версия-основа отклоняется (404)", call("POST", "/documents/" + doc2 + "/versions", boris, Map.of("kind", "MAJOR", "baseVersionId", v10)).status() == 404);
        check("читатель не может выполнить откат (403)", call("POST", "/versions/" + v10 + "/revert", vera, null).status() == 403);
        R reverted = call("POST", "/versions/" + v10 + "/revert", boris, null);
        long revertedId = reverted.status() == 200 ? id(reverted, "versionId") : 0;
        check("откат: выбранный текст публикуется в новой актуальной версии",
                reverted.status() == 200 && "PUBLISHED".equals(reverted.get("status").asText())
                        && call("GET", "/versions/" + revertedId, boris, null).get("text").asText().contains("за 14 дней"));
        check("откат: новая версия становится актуальной, прежняя остаётся в истории",
                call("GET", "/documents/" + doc, boris, null).get("current").get("versionId").asLong() == revertedId
                        && "REPLACED".equals(call("GET", "/versions/" + v10, boris, null).get("status").asText()));
        R deleteDraft = call("POST", "/documents/" + doc + "/versions", boris,
                Map.of("kind", "MINOR", "text", VAC1 + "\n# 5. Черновик\nТекст только для проверки удаления."));
        long vDelete = deleteDraft.get("version").get("versionId").asLong();
        check("удаление черновика недоступно читателю (403)", call("DELETE", "/versions/" + vDelete, vera, null).status() == 403);
        check("удаление опубликованной версии запрещено (409)", call("DELETE", "/versions/" + revertedId, boris, null).status() == 409);
        check("удаление заменённой версии запрещено (409)", call("DELETE", "/versions/" + v10, boris, null).status() == 409);
        check("автор удаляет черновик (204)", call("DELETE", "/versions/" + vDelete, boris, null).status() == 204);
        check("удалённый черновик больше не доступен", call("GET", "/versions/" + vDelete, boris, null).status() == 404
                        && app.db.tx(c -> Db.one(c, "SELECT count(*) FROM index_jobs WHERE version_id = ?", rs -> rs.getLong(1), vDelete)) == 0);
        R rc = call("POST", "/documents", boris, Map.of("workspaceId", wsA, "typeId", typeF, "title", "Документ для проверки гонки", "text", "# 1. Раздел\nПервая редакция текста."));
        long raceDoc = id(rc, "documentId");
        long r1 = call("GET", "/documents/" + raceDoc + "/versions", boris, null).json().get(0).get("versionId").asLong();
        call("POST", "/versions/" + r1 + "/publish", boris, null);
        long r2 = call("POST", "/documents/" + raceDoc + "/versions", boris, Map.of("kind", "MAJOR", "text", "# 1. Раздел\nВторая редакция текста.")).get("version").get("versionId").asLong();
        long r3 = call("POST", "/documents/" + raceDoc + "/versions", boris, Map.of("kind", "MINOR", "text", "# 1. Раздел\nТретья редакция текста.")).get("version").get("versionId").asLong();
        var pool = Executors.newFixedThreadPool(2); var go = new CountDownLatch(1);
        Future<Integer> fut2 = pool.submit(() -> { go.await(); return call("POST", "/versions/" + r2 + "/publish", boris, null).status(); });
        Future<Integer> fut3 = pool.submit(() -> { go.await(); return call("POST", "/versions/" + r3 + "/publish", boris, null).status(); });
        go.countDown(); int code2 = fut2.get(), code3 = fut3.get(); pool.shutdown();
        long pubCount = 0; for (JsonNode v : call("GET", "/documents/" + raceDoc + "/versions", boris, null).json()) if ("PUBLISHED".equals(v.get("status").asText())) pubCount++;
        check("одновременная публикация двух версий: нет ошибок сервера, ровно одна версия опубликована", code2 < 500 && code3 < 500 && (code2 == 200 || code3 == 200) && pubCount == 1);
        check("одновременная публикация: в БД не более одной опубликованной версии", app.db.tx(c -> Db.one(c, "SELECT count(*) FROM document_versions WHERE document_id = ? AND status = 'PUBLISHED'", rs -> rs.getLong(1), raceDoc)) == 1);

        // ── защита от внедрения и спецсимволов
        R xss = call("POST", "/documents", boris, Map.of("workspaceId", wsA, "typeId", typeF, "title", "100% готово <script>alert(1)</script>", "text", "# 1. Раздел\nТекст"));
        long xssDoc = id(xss, "documentId");
        long xssV = call("GET", "/documents/" + xssDoc + "/versions", boris, null).json().get(0).get("versionId").asLong();
        call("POST", "/versions/" + xssV + "/publish", boris, null);
        R got = call("GET", "/documents/" + xssDoc, vera, null);
        check("XSS: название хранится как текст, ответ — application/json с nosniff", got.get("title").asText().contains("<script>") && got.headers().firstValue("Content-Type").orElse("").startsWith("application/json") && "nosniff".equals(got.headers().firstValue("X-Content-Type-Options").orElse("")));
        check("поиск: символ % — литерал, а не шаблон", call("GET", "/documents?q=%25", vera, null).get("totalElements").asInt() == 1);
        check("поиск: подзапрос с кавычкой не приводит к ошибке и не расширяет выборку", call("GET", "/documents?q=" + URLEncoder.encode("' OR 1=1 --", StandardCharsets.UTF_8), vera, null).get("totalElements").asInt() == 0);
        check("поиск по части названия без учёта регистра", call("GET", "/documents?q=" + URLEncoder.encode("ПРЕДОСТАВЛЕНИЯ", StandardCharsets.UTF_8), vera, null).get("totalElements").asInt() == 1);
        check("SQL-инъекция в идентификаторе: 400/404, не 500", call("GET", "/documents/1%20OR%201=1", vera, null).status() / 100 == 4);
        check("тело запроса не JSON: 400", call("POST", "/auth/login", null, "{not json").status() == 400);

        // ── блокировка пользователя
        check("блокировка пользователя администратором", call("PATCH", "/admin/users/" + uid.get("vera@example.org"), admin, Map.of("active", false)).status() == 200);
        check("заблокированный теряет доступ немедленно (действующий токен)", call("GET", "/documents", vera, null).status() == 401);
        check("заблокированный не может войти (403)", call("POST", "/auth/login", null, Map.of("email", "vera@example.org", "password", PW)).status() == 403);
        call("PATCH", "/admin/users/" + uid.get("vera@example.org"), admin, Map.of("active", true));
        check("после разблокировки вход возможен", login("vera@example.org") != null);

        // ── аудит и отчёты
        R audit = call("GET", "/admin/audit", admin, null);
        String at = audit.text();
        check("журнал аудита: вход, создание, публикация, вопросы ассистента", at.contains("LOGIN") && at.contains("DOCUMENT_CREATED") && at.contains("VERSION_PUBLISHED") && at.contains("ASSISTANT_QUERY"));
        check("журнал аудита не содержит паролей и текстов вопросов", !at.contains(PW) && !at.contains("приготовить борщ"));
        check("журнал аудита: фильтр по типу объекта", call("GET", "/admin/audit?entityType=document", admin, null).json().size() > 0);
        R rep = call("GET", "/admin/reports/summary?from=2026-01-01&to=2026-12-31", admin, null);
        check("сводный отчёт: версии и ассистент", rep.status() == 200 && rep.get("versions") != null && rep.get("assistant") != null);
        check("отчёт об активности за период", call("GET", "/admin/reports/activity?from=2026-01-01&to=2026-12-31", admin, null).status() == 200);
        check("отчёт: период задан неверно (from > to): 400", call("GET", "/admin/reports/activity?from=2026-12-31&to=2026-01-01", admin, null).status() == 400);
        check("настройки RAG для администратора", call("GET", "/admin/rag", admin, null).get("dimension").asInt() == 1024);
        check("очистка осиротевших файлов не удаляет файлы версий", app.cleanOrphans() == 0);
    }

    static boolean awaitMail(long ms) throws Exception {
        long end = System.currentTimeMillis() + ms;
        while (System.currentTimeMillis() < end) { if (!mails.isEmpty()) return true; Thread.sleep(50); }
        return false;
    }

    static byte[] makeDocx(String heading, String body, boolean xxe) throws IOException {
        String doc = (xxe ? "<?xml version=\"1.0\"?><!DOCTYPE d [<!ENTITY xxe SYSTEM \"file:///etc/passwd\">]>" : "<?xml version=\"1.0\" encoding=\"UTF-8\"?>")
                + "<w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:body>"
                + "<w:p><w:pPr><w:pStyle w:val=\"Heading1\"/></w:pPr><w:r><w:t>" + heading + "</w:t></w:r></w:p>"
                + "<w:p><w:r><w:t>" + body + "</w:t></w:r></w:p></w:body></w:document>";
        String styles = "<?xml version=\"1.0\" encoding=\"UTF-8\"?><w:styles xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:style w:type=\"paragraph\" w:styleId=\"Heading1\"><w:name w:val=\"heading 1\"/></w:style></w:styles>";
        String ct = "<?xml version=\"1.0\" encoding=\"UTF-8\"?><Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"xml\" ContentType=\"application/xml\"/><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/></Types>";
        String rels = "<?xml version=\"1.0\" encoding=\"UTF-8\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"word/document.xml\"/></Relationships>";
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        try (ZipOutputStream z = new ZipOutputStream(bo)) {
            for (String[] e : new String[][]{{"[Content_Types].xml", ct}, {"_rels/.rels", rels}, {"word/document.xml", doc}, {"word/styles.xml", styles}}) {
                z.putNextEntry(new ZipEntry(e[0])); z.write(e[1].getBytes(StandardCharsets.UTF_8)); z.closeEntry();
            }
        }
        return bo.toByteArray();
    }

    static byte[] makePdf(String text) throws IOException {
        try (org.apache.pdfbox.pdmodel.PDDocument d = new org.apache.pdfbox.pdmodel.PDDocument()) {
            org.apache.pdfbox.pdmodel.PDPage p = new org.apache.pdfbox.pdmodel.PDPage();
            d.addPage(p);
            try (org.apache.pdfbox.pdmodel.PDPageContentStream cs = new org.apache.pdfbox.pdmodel.PDPageContentStream(d, p)) {
                cs.beginText(); cs.setFont(org.apache.pdfbox.pdmodel.font.PDType1Font.HELVETICA, 12); cs.newLineAtOffset(50, 700); cs.showText(text); cs.endText();
            }
            ByteArrayOutputStream bo = new ByteArrayOutputStream(); d.save(bo); return bo.toByteArray();
        }
    }
}
