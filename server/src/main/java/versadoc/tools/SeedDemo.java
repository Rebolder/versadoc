package versadoc.tools;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.util.*;

/**
 * Наполнение демонстрационными данными через REST API (как это делали бы пользователи):
 * пространства, типы, пользователи, роли, документы и версии из eval/demo-manifest.json.
 * Для демонстрации режима «на дату» даты публикации проставляются напрямую в БД (если задан DB_URL).
 * Запуск: SeedDemo BASE_URL ADMIN_EMAIL ADMIN_PASSWORD EVAL_DIR
 */
public final class SeedDemo {
    static final ObjectMapper M = new ObjectMapper();
    static final HttpClient HTTP = HttpClient.newHttpClient();
    static String base, token;

    static JsonNode call(String method, String path, Object body, int... ok) throws Exception {
        HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(base + path)).header("Content-Type", "application/json");
        if (token != null) b.header("Authorization", "Bearer " + token);
        HttpRequest.BodyPublisher bp = body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(M.writeValueAsString(body), StandardCharsets.UTF_8);
        HttpResponse<String> r = HTTP.send(b.method(method, bp).build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        int[] good = ok.length == 0 ? new int[]{200, 201, 202, 204} : ok;
        for (int g : good) if (g == r.statusCode()) return r.body().isBlank() ? null : M.readTree(r.body());
        throw new IllegalStateException(method + " " + path + " -> " + r.statusCode() + " " + r.body());
    }

    static long wsId(String name) throws Exception {
        for (JsonNode w : call("GET", "/admin/workspaces", null)) if (w.get("name").asText().equals(name)) return w.get("workspaceId").asLong();
        return call("POST", "/admin/workspaces", Map.of("name", name, "description", "Демонстрационное пространство")).get("workspaceId").asLong();
    }

    static long typeId(String name) throws Exception {
        for (JsonNode t : call("GET", "/document-types", null)) if (t.get("name").asText().equals(name)) return t.get("typeId").asLong();
        return call("POST", "/admin/document-types", Map.of("name", name)).get("typeId").asLong();
    }

    static long user(String email, String name, String pw) throws Exception {
        for (JsonNode u : call("GET", "/admin/users?q=" + email, null)) if (u.get("email").asText().equalsIgnoreCase(email)) return u.get("userId").asLong();
        return call("POST", "/admin/users", Map.of("email", email, "fullName", name, "password", pw)).get("userId").asLong();
    }

    static void login(String email, String pw) throws Exception {
        token = null;
        token = call("POST", "/auth/login", Map.of("email", email, "password", pw)).get("accessToken").asText();
    }

    public static void main(String[] a) throws Exception {
        base = a[0].replaceAll("/+$", "") + "/api/v1";
        String adminEmail = a[1], pw = a[2];
        Path eval = Path.of(a[3]);
        login(adminEmail, pw);
        long acc = wsId("Бухгалтерия"), it = wsId("ИТ-отдел");
        long uBoris = user("boris@example.org", "Борис Кузнецов", pw), uVera = user("vera@example.org", "Вера Лебедева", pw), uDmitry = user("dmitry@example.org", "Дмитрий Орлов", pw);
        call("PUT", "/admin/workspaces/" + acc + "/members/" + uBoris, Map.of("roles", List.of("reader", "author")));
        call("PUT", "/admin/workspaces/" + acc + "/members/" + uVera, Map.of("roles", List.of("reader")));
        call("PUT", "/admin/workspaces/" + it + "/members/" + uVera, Map.of("roles", List.of("reader")));
        call("PUT", "/admin/workspaces/" + it + "/members/" + uDmitry, Map.of("roles", List.of("reader", "author")));
        call("PUT", "/admin/workspaces/" + acc + "/members/" + uDmitry, Map.of("roles", List.of("reader")));
        // администратор не получает доступ к содержимому: для демонстрации ему выдаются роли читателя в обоих пространствах
        long uAnna = call("GET", "/me", null).get("userId").asLong();
        call("PUT", "/admin/workspaces/" + acc + "/members/" + uAnna, Map.of("roles", List.of("reader", "admin")));
        call("PUT", "/admin/workspaces/" + it + "/members/" + uAnna, Map.of("roles", List.of("reader", "admin")));

        JsonNode manifest = M.readTree(Files.readString(eval.resolve("demo-manifest.json")));
        Map<String, Long> wsByName = Map.of("Бухгалтерия", acc, "ИТ-отдел", it);
        Map<String, Long> types = new HashMap<>();
        for (JsonNode d : manifest) types.computeIfAbsent(d.get("type").asText(), n -> { try { return typeId(n); } catch (Exception e) { throw new RuntimeException(e); } });
        List<Object[]> backdates = new ArrayList<>();   // {versionId, date, nextDate|null}
        int docs = 0, vers = 0;
        for (JsonNode d : manifest) {
            long ws = wsByName.get(d.get("workspace").asText());
            long type = types.get(d.get("type").asText());
            boolean accounting = ws == acc;
            login(accounting ? "boris@example.org" : "dmitry@example.org", pw);
            long docId = 0; long prevVersion = 0; String prevDate = null; Object[] prev = null;
            for (JsonNode v : d.get("versions")) {
                String text = Files.readString(eval.resolve("corpus").resolve(v.get("file").asText()), StandardCharsets.UTF_8);
                long versionId;
                if (docId == 0) {
                    ObjectNode body = M.createObjectNode().put("workspaceId", ws).put("typeId", type).put("title", d.get("title").asText())
                            .put("text", text).put("changeNote", v.get("note").asText());
                    docId = call("POST", "/documents", body).get("documentId").asLong();
                    versionId = call("GET", "/documents/" + docId + "/versions", null).get(0).get("versionId").asLong();
                } else {
                    ObjectNode body = M.createObjectNode().put("kind", v.get("kind").asText()).put("text", text).put("changeNote", v.get("note").asText());
                    versionId = call("POST", "/documents/" + docId + "/versions", body).get("version").get("versionId").asLong();
                }
                vers++;
                if (v.get("publish").asBoolean()) {
                    call("POST", "/versions/" + versionId + "/publish", null);
                    String bd = v.has("backdate") ? v.get("backdate").asText() : null;
                    if (bd != null) {
                        if (prev != null) prev[2] = bd;
                        prev = new Object[]{versionId, bd, null};
                        backdates.add(prev);
                    }
                }
            }
            docs++;
        }
        String dbUrl = System.getenv("DB_URL");
        if (dbUrl != null && !backdates.isEmpty()) {
            try (Connection c = DriverManager.getConnection(dbUrl, System.getenv().getOrDefault("DB_USER", "versadoc"), System.getenv().getOrDefault("DB_PASSWORD", "versadoc"))) {
                for (Object[] b : backdates) {
                    try (PreparedStatement ps = c.prepareStatement("UPDATE document_versions SET published_at = ?::date + time '10:00', replaced_at = CASE WHEN ?::date IS NULL THEN replaced_at ELSE ?::date + time '10:00' END WHERE version_id = ?")) {
                        ps.setString(1, (String) b[1]); ps.setString(2, (String) b[2]); ps.setString(3, (String) b[2]); ps.setLong(4, (Long) b[0]);
                        ps.executeUpdate();
                    }
                }
            }
        }
        System.out.println("Демо-данные созданы: документов " + docs + ", версий " + vers + (dbUrl != null ? ", даты публикации проставлены для " + backdates.size() + " версий" : ""));
    }
}
