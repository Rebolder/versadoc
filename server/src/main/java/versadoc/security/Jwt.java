package versadoc.security;

import com.fasterxml.jackson.databind.JsonNode;
import versadoc.web.Json;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;

/** Токен JWT (RFC 7519) с подписью HMAC-SHA-256. Роль в токен не включается: она определяется при каждом запросе. */
public final class Jwt {
    public record Claims(long userId, String type, long expiresAt) {}

    private static final Base64.Encoder ENC = Base64.getUrlEncoder().withoutPadding();
    private static final Base64.Decoder DEC = Base64.getUrlDecoder();
    private final byte[] key;

    public Jwt(String secret) { this.key = secret.getBytes(StandardCharsets.UTF_8); }

    public String issue(long userId, String type, int ttlSeconds, Instant now) {
        Map<String, Object> header = new LinkedHashMap<>();
        header.put("alg", "HS256"); header.put("typ", "JWT");
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("sub", String.valueOf(userId)); payload.put("typ", type);
        payload.put("iat", now.getEpochSecond()); payload.put("exp", now.getEpochSecond() + ttlSeconds);
        String head = ENC.encodeToString(Json.write(header)) + "." + ENC.encodeToString(Json.write(payload));
        return head + "." + ENC.encodeToString(sign(head));
    }

    /** Возвращает утверждения, если подпись верна, срок действия не истёк и тип токена совпадает. */
    public Optional<Claims> verify(String token, String expectedType, Instant now) {
        try {
            String[] p = token.split("\\.");
            if (p.length != 3) return Optional.empty();
            JsonNode header = Json.MAPPER.readTree(DEC.decode(p[0]));
            if (!"HS256".equals(header.path("alg").asText())) return Optional.empty();     // подмена алгоритма (alg=none) отклоняется
            if (!MessageDigest.isEqual(sign(p[0] + "." + p[1]), DEC.decode(p[2]))) return Optional.empty();
            JsonNode body = Json.MAPPER.readTree(DEC.decode(p[1]));
            long exp = body.path("exp").asLong();
            if (exp <= now.getEpochSecond() || !expectedType.equals(body.path("typ").asText())) return Optional.empty();
            return Optional.of(new Claims(Long.parseLong(body.path("sub").asText()), body.path("typ").asText(), exp));
        } catch (Exception e) {
            return Optional.empty();
        }
    }

    private byte[] sign(String data) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key, "HmacSHA256"));
            return mac.doFinal(data.getBytes(StandardCharsets.US_ASCII));
        } catch (Exception e) { throw new IllegalStateException(e); }
    }
}
