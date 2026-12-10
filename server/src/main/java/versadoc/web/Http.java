package versadoc.web;

import com.fasterxml.jackson.databind.JsonNode;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import java.util.concurrent.Executors;
import java.util.function.Function;

/** HTTP-сервер на стандартной библиотеке JDK: маршрутизация REST, проверка токена, ошибки RFC 9457, раздача статических файлов клиента. */
public final class Http {
    public record Principal(long userId, String email, String fullName) {}

    public record Response(int status, byte[] body, String contentType, Map<String, String> headers) {
        public static Response json(int status, Object o) { return new Response(status, Json.write(o), "application/json; charset=utf-8", Map.of()); }
        public static Response bytes(String type, byte[] data, Map<String, String> headers) { return new Response(200, data, type, headers); }
    }

    public interface Handler { Object handle(Ctx c) throws Exception; }
    @FunctionalInterface public interface StreamHandler { void write(OutputStream out) throws Exception; }

    public static final class StreamingResponse {
        private final String contentType;
        private final Map<String, String> headers;
        private final StreamHandler handler;
        public StreamingResponse(String contentType, Map<String, String> headers, StreamHandler handler) {
            this.contentType = contentType; this.headers = Map.copyOf(headers); this.handler = handler;
        }
        void send(HttpExchange ex) throws IOException {
            ex.getResponseHeaders().set("Content-Type", contentType);
            headers.forEach((k, v) -> ex.getResponseHeaders().set(k, v));
            ex.sendResponseHeaders(200, 0);
            try (OutputStream out = ex.getResponseBody()) {
                try { handler.write(out); }
                catch (IOException e) { System.err.println("Client closed streaming response: " + e.getClass().getSimpleName()); }
                catch (Exception e) { System.err.println("Streaming response failed: " + e.getClass().getSimpleName()); }
            }
        }
    }

    /** Контекст запроса. */
    public static final class Ctx {
        public final String method, path;
        public final Map<String, String> params, query;
        public final byte[] body;
        public final String contentType;
        public final Principal user;

        Ctx(String method, String path, Map<String, String> params, Map<String, String> query, byte[] body, String contentType, Principal user) {
            this.method = method; this.path = path; this.params = params; this.query = query; this.body = body; this.contentType = contentType; this.user = user;
        }

        public JsonNode json() {
            if (body.length == 0) throw ApiException.badRequest("Пустое тело запроса");
            JsonNode n = Json.parse(body);
            if (n == null || !n.isObject()) throw ApiException.badRequest("Ожидается JSON-объект");
            return n;
        }

        public long id(String name) {
            try { return Long.parseLong(params.get(name)); }
            catch (NumberFormatException e) { throw ApiException.notFound("Некорректный идентификатор"); }
        }

        public Long queryLong(String name) {
            String v = query.get(name);
            if (v == null || v.isBlank()) return null;
            try { return Long.parseLong(v.strip()); }
            catch (NumberFormatException e) { throw ApiException.badRequest("Параметр " + name + " должен быть числом").field(name, "Ожидается число"); }
        }

        public int queryInt(String name, int def, int min, int max) {
            Long v = queryLong(name);
            if (v == null) return def;
            if (v < min || v > max) throw ApiException.badRequest("Параметр " + name + " вне диапазона " + min + "–" + max).field(name, "Допустимо " + min + "–" + max);
            return v.intValue();
        }

        public java.time.LocalDate queryDate(String name) {
            String v = query.get(name);
            if (v == null || v.isBlank()) return null;
            try { return java.time.LocalDate.parse(v.strip()); }
            catch (java.time.format.DateTimeParseException e) { throw ApiException.badRequest("Параметр " + name + " должен быть датой ГГГГ-ММ-ДД").field(name, "Формат даты ГГГГ-ММ-ДД"); }
        }
    }

    private record Route(String method, String[] segments, boolean auth, Handler handler) {}

    private final List<Route> routes = new ArrayList<>();
    private final Function<String, Principal> authenticator;
    private final Path staticDir;
    private final long maxBody;
    private HttpServer server;

    public Http(Function<String, Principal> authenticator, Path staticDir, long maxBody) {
        this.authenticator = authenticator;
        this.staticDir = staticDir;
        this.maxBody = maxBody;
    }

    public void route(String method, String pattern, boolean auth, Handler h) {
        routes.add(new Route(method, pattern.substring(1).split("/"), auth, h));
    }

    public int start(int port) throws IOException {
        server = HttpServer.create(new InetSocketAddress(port), 128);
        server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
        server.createContext("/", this::dispatch);
        server.start();
        return server.getAddress().getPort();
    }

    public void stop() { if (server != null) server.stop(0); }

    private void dispatch(HttpExchange ex) throws IOException {
        long t0 = System.nanoTime();
        int status = 500;
        String path = ex.getRequestURI().getRawPath();
        try {
            secure(ex);
            if (path.startsWith("/api/v1/")) status = api(ex, path.substring("/api/v1".length()));
            else status = serveStatic(ex, path);
        } catch (Throwable t) {
            status = 500;
            try { respond(ex, problem(new ApiException(500, "internal", "Внутренняя ошибка", "Повторите действие позже"), path)); } catch (IOException ignored) { /* ничего */ }
        } finally {
            System.out.printf("%s %s -> %d (%d мс)%n", ex.getRequestMethod(), path, status, (System.nanoTime() - t0) / 1_000_000);
            ex.close();
        }
    }

    private static void secure(HttpExchange ex) {
        var h = ex.getResponseHeaders();
        h.set("X-Content-Type-Options", "nosniff");
        h.set("X-Frame-Options", "DENY");
        h.set("Referrer-Policy", "no-referrer");
        h.set("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'");
        h.set("Cache-Control", "no-store");
    }

    private int api(HttpExchange ex, String path) throws IOException {
        Response r;
        try {
            String method = ex.getRequestMethod();
            String[] seg = path.substring(1).split("/");
            Route matched = null;
            Map<String, String> params = new HashMap<>();
            boolean pathKnown = false;
            for (Route rt : routes) {
                Map<String, String> p = match(rt.segments, seg);
                if (p == null) continue;
                pathKnown = true;
                if (rt.method.equals(method)) { matched = rt; params = p; break; }
            }
            if (matched == null) {
                throw pathKnown ? new ApiException(405, "method-not-allowed", "Метод не поддерживается", null)
                                : ApiException.notFound("Неизвестный адрес");
            }
            Principal user = null;
            if (matched.auth) {
                String h = ex.getRequestHeaders().getFirst("Authorization");
                if (h == null || !h.startsWith("Bearer ")) throw ApiException.unauthorized("Требуется токен доступа");
                user = authenticator.apply(h.substring(7).strip());
            }
            byte[] body = readBody(ex);
            Map<String, String> q = parseQuery(ex.getRequestURI().getRawQuery());
            Ctx ctx = new Ctx(method, path, params, q, body, ex.getRequestHeaders().getFirst("Content-Type"), user);
            Object out = matched.handler.handle(ctx);
            if (out instanceof StreamingResponse stream) {
                stream.send(ex);
                return 200;
            }
            if (out == null) r = new Response(204, new byte[0], null, Map.of());
            else if (out instanceof Response resp) r = resp;
            else r = Response.json(200, out);
        } catch (ApiException e) {
            r = problem(e, path);
        } catch (Throwable t) {
            t.printStackTrace();
            r = problem(new ApiException(500, "internal", "Внутренняя ошибка", "Повторите действие позже"), path);
        }
        respond(ex, r);
        return r.status;
    }

    /** Слишком большое тело дочитывается и отбрасывается (в пределах 64 МБ), чтобы клиент получил ответ 413, а не сброс соединения. */
    private static void drain(java.io.InputStream in) {
        try { in.readNBytes(0); byte[] buf = new byte[65536]; long left = 64L << 20; int n; while (left > 0 && (n = in.read(buf, 0, (int) Math.min(buf.length, left))) > 0) left -= n; }
        catch (IOException ignored) { }
    }

    private byte[] readBody(HttpExchange ex) throws IOException {
        String m = ex.getRequestMethod();
        if (m.equals("GET") || m.equals("HEAD") || m.equals("DELETE")) return new byte[0];
        String cl = ex.getRequestHeaders().getFirst("Content-Length");
        if (cl != null) {
            try { if (Long.parseLong(cl) > maxBody) { drain(ex.getRequestBody()); throw new ApiException(413, "too-large", "Слишком большой запрос", "Размер запроса превышает допустимый"); } }
            catch (NumberFormatException e) { throw ApiException.badRequest("Некорректный заголовок Content-Length"); }
        }
        try (var in = ex.getRequestBody()) {
            byte[] data = in.readNBytes((int) maxBody + 1);
            if (data.length > maxBody) { drain(in); throw new ApiException(413, "too-large", "Слишком большой запрос", "Размер запроса превышает допустимый"); }
            return data;
        }
    }

    static Map<String, String> match(String[] pattern, String[] seg) {
        if (pattern.length != seg.length) return null;
        Map<String, String> p = new HashMap<>();
        for (int i = 0; i < pattern.length; i++) {
            if (pattern[i].startsWith("{")) p.put(pattern[i].substring(1, pattern[i].length() - 1), URLDecoder.decode(seg[i], StandardCharsets.UTF_8));
            else if (!pattern[i].equals(seg[i])) return null;
        }
        return p;
    }

    static Map<String, String> parseQuery(String raw) {
        Map<String, String> q = new HashMap<>();
        if (raw == null || raw.isEmpty()) return q;
        for (String kv : raw.split("&")) {
            int i = kv.indexOf('=');
            String k = URLDecoder.decode(i < 0 ? kv : kv.substring(0, i), StandardCharsets.UTF_8);
            String v = i < 0 ? "" : URLDecoder.decode(kv.substring(i + 1), StandardCharsets.UTF_8);
            q.putIfAbsent(k, v);
        }
        return q;
    }

    private static Response problem(ApiException e, String instance) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("type", "https://versadoc.example.org/problems/" + e.slug);
        m.put("title", e.title);
        m.put("status", e.status);
        m.put("detail", e.getMessage());
        m.put("instance", instance);
        if (!e.errors.isEmpty()) m.put("errors", e.errors);
        return new Response(e.status, Json.write(m), "application/problem+json; charset=utf-8", Map.of());
    }

    private static void respond(HttpExchange ex, Response r) throws IOException {
        if (r.contentType != null) ex.getResponseHeaders().set("Content-Type", r.contentType);
        r.headers.forEach((k, v) -> ex.getResponseHeaders().set(k, v));
        if (r.status == 204 || r.body.length == 0) { ex.sendResponseHeaders(r.status, -1); return; }
        ex.sendResponseHeaders(r.status, r.body.length);
        try (OutputStream os = ex.getResponseBody()) { os.write(r.body); }
    }

    private static final Map<String, String> TYPES = Map.of(
            "html", "text/html; charset=utf-8", "js", "text/javascript; charset=utf-8", "css", "text/css; charset=utf-8",
            "svg", "image/svg+xml", "png", "image/png", "ico", "image/x-icon", "json", "application/json", "map", "application/json", "woff2", "font/woff2");

    private int serveStatic(HttpExchange ex, String rawPath) throws IOException {
        if (!ex.getRequestMethod().equals("GET") && !ex.getRequestMethod().equals("HEAD")) { respond(ex, problem(new ApiException(405, "method-not-allowed", "Метод не поддерживается", null), rawPath)); return 405; }
        String p = URLDecoder.decode(rawPath, StandardCharsets.UTF_8);
        if (p.equals("/") || p.isEmpty()) p = "/index.html";
        Path base = staticDir.toAbsolutePath().normalize();
        Path f = base.resolve(p.substring(1)).normalize();
        if (!f.startsWith(base) || !Files.isRegularFile(f)) {
            respond(ex, problem(ApiException.notFound("Страница не найдена"), rawPath));
            return 404;
        }
        String name = f.getFileName().toString();
        String ext = name.contains(".") ? name.substring(name.lastIndexOf('.') + 1) : "";
        Map<String, String> h = new HashMap<>();
        if (p.startsWith("/assets/")) h.put("Cache-Control", "public, max-age=31536000, immutable");
        respond(ex, new Response(200, Files.readAllBytes(f), TYPES.getOrDefault(ext, "application/octet-stream"), h));
        return 200;
    }
}
