package versadoc.adapters;

import com.fasterxml.jackson.databind.JsonNode;
import versadoc.Config;
import versadoc.algo.Indexer;
import versadoc.algo.RagAnswer;
import versadoc.web.Json;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Адаптер сервиса языковой модели с совместимым программным интерфейсом (HTTPS, JSON):
 * POST /embeddings и POST /chat/completions. Реализует порты EmbeddingClient, Embedder и Chat.
 */
public final class LlmClient implements Indexer.EmbeddingClient, RagAnswer.Embedder, RagAnswer.StreamingChat {
    private static final String SYSTEM = "Ты помощник по внутренним документам организации. Отвечай кратко на русском языке только по предоставленным фрагментам. "
            + "Каждый тезис подтверждай ссылкой на фрагмент в формате [1]. Не показывай внутренние рассуждения, план или процесс; верни только готовый ответ.";

    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
    private final String baseUrl, apiKey, embeddingModel, chatModel;

    public LlmClient(Config cfg) {
        this.baseUrl = cfg.llmUrl().replaceAll("/+$", "");
        this.apiKey = cfg.llmApiKey();
        this.embeddingModel = cfg.embeddingModel();
        this.chatModel = cfg.chatModel();
    }

    @Override
    public List<float[]> embed(List<String> texts) throws Indexer.LlmException {
        JsonNode r = post("/embeddings", Map.of("model", embeddingModel, "input", texts), Duration.ofSeconds(30));
        JsonNode data = r.path("data");
        if (!data.isArray()) throw new Indexer.LlmException("Некорректный ответ сервиса векторов");
        List<float[]> out = new ArrayList<>();
        for (JsonNode d : data) {
            JsonNode e = d.path("embedding");
            if (!e.isArray()) throw new Indexer.LlmException("Некорректный ответ сервиса векторов");
            float[] v = new float[e.size()];
            for (int i = 0; i < v.length; i++) v[i] = (float) e.get(i).asDouble();
            out.add(v);
        }
        return out;
    }

    @Override
    public float[] embedQuestion(String q) throws Indexer.LlmException {
        List<float[]> v = embed(List.of(q));
        if (v.size() != 1) throw new Indexer.LlmException("Число векторов не совпадает");
        return v.get(0);
    }

    @Override
    public String completeStreaming(String prompt, java.util.function.Consumer<String> onDelta) throws Indexer.LlmException {
        Map<String, Object> request = new HashMap<>(Map.of("model", chatModel, "temperature", 0.1, "max_tokens", 2048,
                "stream", true,
                "messages", List.of(Map.of("role", "system", "content", SYSTEM), Map.of("role", "user", "content", prompt))));
        if (baseUrl.matches("(?i)^https?://[^/]+:11434(?:/.*)?$")) request.put("think", true);
        try {
            HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(baseUrl + "/chat/completions"))
                    .timeout(Duration.ofSeconds(120)).header("Content-Type", "application/json").header("Accept", "text/event-stream")
                    .POST(HttpRequest.BodyPublishers.ofByteArray(Json.write(request)));
            if (!apiKey.isEmpty()) b.header("Authorization", "Bearer " + apiKey);
            HttpResponse<java.io.InputStream> response = http.send(b.build(), HttpResponse.BodyHandlers.ofInputStream());
            if (response.statusCode() / 100 != 2) {
                try (var in = response.body()) { in.readAllBytes(); }
                throw new Indexer.LlmException("Сервис языковой модели вернул код " + response.statusCode());
            }
            StringBuilder full = new StringBuilder();
            String contentType = response.headers().firstValue("Content-Type").orElse("");
            try (var in = new java.io.BufferedReader(new java.io.InputStreamReader(response.body(), java.nio.charset.StandardCharsets.UTF_8))) {
                if (!contentType.toLowerCase(java.util.Locale.ROOT).contains("text/event-stream")) {
                    JsonNode regular = Json.MAPPER.readTree(in);
                    String text = regular.path("choices").path(0).path("message").path("content").asText("");
                    if (!text.isEmpty()) { full.append(text); onDelta.accept(text); }
                } else {
                    String line;
                    while ((line = in.readLine()) != null) {
                        if (!line.startsWith("data:")) continue;
                        String data = line.substring(5).strip();
                        if (data.isEmpty() || data.equals("[DONE]")) continue;
                        JsonNode event = Json.MAPPER.readTree(data);
                        String delta = event.path("choices").path(0).path("delta").path("content").asText("");
                        if (!delta.isEmpty()) { full.append(delta); onDelta.accept(delta); }
                    }
                }
            }
            if (full.isEmpty()) throw new Indexer.LlmException("Пустой ответ модели");
            return full.toString();
        } catch (IOException e) {
            throw new Indexer.LlmException("Поток ответа модели оборвался: " + e.getClass().getSimpleName());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new Indexer.LlmException("Запрос к сервису прерван");
        } catch (IllegalArgumentException e) {
            throw new Indexer.LlmException("Некорректный адрес сервиса языковой модели");
        }
    }

    private JsonNode post(String path, Object body, Duration timeout) throws Indexer.LlmException {
        try {
            HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(baseUrl + path)).timeout(timeout)
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofByteArray(Json.write(body)));
            if (!apiKey.isEmpty()) b.header("Authorization", "Bearer " + apiKey);
            HttpResponse<byte[]> resp = http.send(b.build(), HttpResponse.BodyHandlers.ofByteArray());
            if (resp.statusCode() / 100 != 2) throw new Indexer.LlmException("Сервис языковой модели вернул код " + resp.statusCode());
            return Json.MAPPER.readTree(resp.body());
        } catch (IOException e) {
            throw new Indexer.LlmException("Сервис языковой модели недоступен: " + e.getClass().getSimpleName());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new Indexer.LlmException("Запрос к сервису прерван");
        } catch (IllegalArgumentException e) {
            throw new Indexer.LlmException("Некорректный адрес сервиса языковой модели");
        }
    }
}
