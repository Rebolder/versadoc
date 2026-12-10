package versadoc.stub;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Имитатор сервиса языковой модели с интерфейсом, совместимым с OpenAI (POST /embeddings, POST /chat/completions).
 * Используется для тестов и демонстрации без внешнего сервиса. Векторы строятся хешированием основ слов (мешок слов, 1024 измерения),
 * ответы – экстрактивные: берётся наиболее подходящее предложение из переданного контекста со ссылкой на фрагмент.
 * Управление отказами для проверки устойчивости: POST /__control {"embeddings":"ok|error|baddim","chat":"ok|error|nocite"}.
 */
public final class LlmStub {
    public static final int DIM = 1024;
    private static final ObjectMapper M = new ObjectMapper();
    private static final Set<String> STOP = Set.of("и", "в", "на", "не", "что", "как", "по", "за", "с", "из", "для", "или", "это", "к", "о", "от", "до", "ли", "а", "но", "у", "же",
            "какой", "какая", "какие", "каком", "сколько", "когда", "где", "кто", "чем", "при", "ко", "во", "об", "его", "ее", "их", "быть", "нужно", "можно");

    private volatile String embeddingsMode = "ok", chatMode = "ok";
    private HttpServer server;

    public static void main(String[] args) throws Exception {
        int port = args.length > 0 ? Integer.parseInt(args[0]) : Integer.parseInt(System.getenv().getOrDefault("STUB_PORT", "9090"));
        new LlmStub().start(port);
        System.out.println("Имитатор языковой модели запущен на порту " + port);
        Thread.currentThread().join();
    }

    public int start(int port) throws IOException {
        server = HttpServer.create(new InetSocketAddress(port), 64);
        server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
        server.createContext("/embeddings", ex -> handle(ex, this::embeddings));
        server.createContext("/chat/completions", ex -> handle(ex, this::chat));
        server.createContext("/__control", ex -> handle(ex, this::control));
        server.start();
        return server.getAddress().getPort();
    }

    public void stop() { if (server != null) server.stop(0); }

    private interface Fn { Object apply(JsonNode body) throws Exception; }

    private void handle(HttpExchange ex, Fn fn) throws IOException {
        try {
            JsonNode body = M.readTree(ex.getRequestBody().readAllBytes());
            if (ex.getRequestURI().getPath().equals("/chat/completions") && body.path("stream").asBoolean(false)) {
                streamChat(ex, body);
                return;
            }
            Object out = fn.apply(body);
            byte[] data = M.writeValueAsBytes(out);
            ex.getResponseHeaders().set("Content-Type", "application/json");
            ex.sendResponseHeaders(200, data.length);
            try (var response = ex.getResponseBody()) { response.write(data); }
        } catch (IllegalStateException e) {
            ex.sendResponseHeaders(503, -1);
            ex.close();
        } catch (Exception e) {
            ex.sendResponseHeaders(400, -1);
            ex.close();
        }
    }

    private Object control(JsonNode b) {
        if (b.has("embeddings")) embeddingsMode = b.get("embeddings").asText();
        if (b.has("chat")) chatMode = b.get("chat").asText();
        return Map.of("embeddings", embeddingsMode, "chat", chatMode);
    }

    // ───── векторы ─────
    private Object embeddings(JsonNode b) {
        if (embeddingsMode.equals("error")) throw new IllegalStateException();
        List<Map<String, Object>> data = new ArrayList<>();
        int i = 0;
        for (JsonNode t : b.get("input")) {
            float[] v = embed(t.asText());
            if (embeddingsMode.equals("baddim")) v = Arrays.copyOf(v, DIM - 1);
            data.add(Map.of("index", i++, "embedding", v));
        }
        return Map.of("model", b.path("model").asText("stub-embedding-1024"), "data", data);
    }

    static List<String> stems(String text) {
        List<String> out = new ArrayList<>();
        Matcher m = Pattern.compile("[\\p{L}\\p{N}]{2,}").matcher(text.toLowerCase().replace('ё', 'е'));
        while (m.find()) {
            String w = m.group();
            if (STOP.contains(w)) continue;
            out.add(w.length() > 5 ? w.substring(0, 5) : w);       // грубая основа слова: первые 5 знаков
        }
        return out;
    }

    public static float[] embed(String text) {
        float[] v = new float[DIM];
        for (String s : stems(text)) {
            long h = 0xcbf29ce484222325L;
            for (int i = 0; i < s.length(); i++) { h ^= s.charAt(i); h *= 0x100000001b3L; }
            int idx = (int) Long.remainderUnsigned(h, DIM);
            v[idx] += ((h >>> 40) & 1) == 0 ? 1f : -1f;
        }
        double n = 0;
        for (float x : v) n += x * x;
        if (n == 0) { v[0] = 1f; return v; }
        float inv = (float) (1.0 / Math.sqrt(n));
        for (int i = 0; i < DIM; i++) v[i] *= inv;
        return v;
    }

    // ───── генерация ─────
    private record Frag(int n, String head, String text) {}

    private void streamChat(HttpExchange ex, JsonNode body) throws IOException {
        if (chatMode.equals("error")) { ex.sendResponseHeaders(503, -1); return; }
        String prompt = "";
        for (JsonNode m : body.path("messages")) if (m.path("role").asText().equals("user")) prompt = m.path("content").asText();
        String text = chatMode.equals("nocite") ? "Ответ без указания источников." : prompt.contains("<changes>") ? summarize(prompt) : answer(prompt);
        ex.getResponseHeaders().set("Content-Type", "text/event-stream; charset=utf-8");
        ex.getResponseHeaders().set("Cache-Control", "no-cache");
        ex.sendResponseHeaders(200, 0);
        try (var out = ex.getResponseBody()) {
            for (int i = 0; i < text.length(); i += 7) {
                String part = text.substring(i, Math.min(i + 7, text.length()));
                Map<String, Object> event = Map.of("choices", List.of(Map.of("delta", Map.of("content", part))));
                out.write(("data: " + M.writeValueAsString(event) + "\n\n").getBytes(StandardCharsets.UTF_8));
                out.flush();
            }
            out.write("data: [DONE]\n\n".getBytes(StandardCharsets.UTF_8));
        } finally { ex.close(); }
    }

    private Object chat(JsonNode b) {
        if (chatMode.equals("error")) throw new IllegalStateException();
        String prompt = "";
        for (JsonNode m : b.get("messages")) if (m.path("role").asText().equals("user")) prompt = m.path("content").asText();
        String answer;
        if (chatMode.equals("nocite")) answer = "Ответ без указания источников.";
        else if (prompt.contains("<changes>")) answer = summarize(prompt);
        else answer = answer(prompt);
        return Map.of("model", b.path("model").asText("stub-chat"), "choices", List.of(Map.of("index", 0, "message", Map.of("role", "assistant", "content", answer))));
    }

    private static String summarize(String prompt) {
        int s = prompt.indexOf("<changes>"), e = prompt.indexOf("</changes>");
        String body = prompt.substring(s + 9, e).strip();
        int sections = 0, added = 0, removed = 0;
        for (String line : body.split("\n")) {
            if (line.startsWith("Раздел")) sections++;
            else if (line.strip().startsWith("+")) added++;
            else if (line.strip().startsWith("-")) removed++;
        }
        return "Изменено разделов: " + sections + ", добавлено предложений: " + added + ", удалено предложений: " + removed + ". Подробности – в списке изменений по разделам.";
    }

    private static String answer(String prompt) {
        List<Frag> frags = new ArrayList<>();
        int cs = prompt.indexOf("<context>"), ce = prompt.indexOf("</context>");
        if (cs < 0 || ce < 0) return "Данных для ответа недостаточно.";
        String ctx = prompt.substring(cs + 9, ce);
        Matcher m = Pattern.compile("(?ms)^\\[(\\d+)] ([^\\n]*)\\n(.*?)(?:\\n\\n|\\z)").matcher(ctx.strip() + "\n\n");
        while (m.find()) frags.add(new Frag(Integer.parseInt(m.group(1)), m.group(2), m.group(3).strip()));
        int qi = prompt.indexOf("Вопрос:");
        String question = qi >= 0 ? prompt.substring(qi + 7).strip() : prompt;
        Set<String> qs = new HashSet<>(stems(question));
        boolean draft = prompt.contains("Подготовь черновик");
        String best = null; int bestN = 0; double bestScore = -1;
        List<String> picked = new ArrayList<>();
        for (Frag f : frags) {
            for (String sent : f.text.split("(?<=[.!?;])\\s+|\\n")) {
                if (sent.isBlank()) continue;
                Set<String> ss = new HashSet<>(stems(sent));
                long common = qs.stream().filter(ss::contains).count();
                double sc = common == 0 ? 0 : common / Math.sqrt(ss.size() + 1.0);
                if (sc > bestScore) { bestScore = sc; best = sent.strip(); bestN = f.n; }
                if (draft && common > 0) picked.add(sent.strip() + " [" + f.n + "]");
            }
        }
        if (draft) return picked.isEmpty() ? "Данных для черновика недостаточно." : String.join(" ", picked.subList(0, Math.min(5, picked.size())));
        if (best == null || bestScore <= 0) return "Данных для ответа недостаточно.";
        return best + " [" + bestN + "]";
    }
}
