package versadoc.web;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.sql.Timestamp;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;

public final class Json {
    private Json() {}

    public static final ObjectMapper MAPPER = new ObjectMapper()
            .configure(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES, false)
            .setSerializationInclusion(JsonInclude.Include.ALWAYS);

    public static byte[] write(Object o) {
        try { return MAPPER.writeValueAsBytes(o); }
        catch (JsonProcessingException e) { throw new IllegalStateException(e); }
    }

    public static String writeString(Object o) {
        try { return MAPPER.writeValueAsString(o); }
        catch (JsonProcessingException e) { throw new IllegalStateException(e); }
    }

    public static JsonNode parse(byte[] body) {
        try { return MAPPER.readTree(body); }
        catch (java.io.IOException e) { throw ApiException.badRequest("Тело запроса не является корректным JSON"); }
    }

    /** Момент времени в формате ISO 8601 (UTC). */
    public static String ts(Timestamp t) {
        return t == null ? null : DateTimeFormatter.ISO_OFFSET_DATE_TIME.format(OffsetDateTime.ofInstant(t.toInstant(), ZoneOffset.UTC));
    }
}
