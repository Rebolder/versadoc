package versadoc.web;

import java.util.ArrayList;
import java.util.List;

/** Ошибка API: преобразуется в ответ application/problem+json (RFC 9457). */
public class ApiException extends RuntimeException {
    public record FieldError(String field, String message) {}

    public final int status;
    public final String slug;
    public final String title;
    public final List<FieldError> errors = new ArrayList<>();

    public ApiException(int status, String slug, String title, String detail) {
        super(detail == null ? title : detail);
        this.status = status;
        this.slug = slug;
        this.title = title;
    }

    public ApiException field(String field, String message) { errors.add(new FieldError(field, message)); return this; }

    public static ApiException badRequest(String detail) { return new ApiException(400, "validation", "Некорректные данные", detail); }
    public static ApiException unauthorized(String detail) { return new ApiException(401, "unauthorized", "Требуется вход в систему", detail); }
    public static ApiException forbidden(String detail) { return new ApiException(403, "forbidden", "Недостаточно прав", detail); }
    public static ApiException notFound(String detail) { return new ApiException(404, "not-found", "Объект не найден", detail); }
    public static ApiException conflict(String slug, String title, String detail) { return new ApiException(409, slug, title, detail); }
}
