package versadoc.web;

import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

/** Минимальный разбор multipart/form-data: текстовые поля и один файл. */
public final class Multipart {
    public record FilePart(String filename, byte[] data) {}

    public final Map<String, String> fields = new HashMap<>();
    public final Map<String, FilePart> files = new HashMap<>();

    public static Multipart parse(String contentType, byte[] body) {
        int i = contentType == null ? -1 : contentType.indexOf("boundary=");
        if (i < 0) throw ApiException.badRequest("Не указана граница multipart");
        String boundary = contentType.substring(i + 9).split(";")[0].strip().replace("\"", "");
        byte[] delim = ("--" + boundary).getBytes(StandardCharsets.ISO_8859_1);
        Multipart m = new Multipart();
        int pos = indexOf(body, delim, 0);
        while (pos >= 0) {
            int start = pos + delim.length;
            if (start + 1 < body.length && body[start] == '-' && body[start + 1] == '-') break;
            start += 2;                                           // CRLF после границы
            int next = indexOf(body, delim, start);
            if (next < 0) break;
            int end = next - 2;                                   // CRLF перед следующей границей
            int headEnd = indexOf(body, "\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1), start);
            if (headEnd < 0 || headEnd > end) { pos = next; continue; }
            String head = new String(body, start, headEnd - start, StandardCharsets.UTF_8);
            byte[] data = java.util.Arrays.copyOfRange(body, headEnd + 4, Math.max(headEnd + 4, end));
            String name = attr(head, "name"), filename = attr(head, "filename");
            if (name != null) {
                if (filename != null) m.files.put(name, new FilePart(filename, data));
                else m.fields.put(name, new String(data, StandardCharsets.UTF_8));
            }
            pos = next;
        }
        return m;
    }

    private static String attr(String head, String key) {
        java.util.regex.Matcher mt = java.util.regex.Pattern.compile("(?i)[; ]" + key + "=\"([^\"]*)\"").matcher(head);
        return mt.find() ? mt.group(1) : null;
    }

    private static int indexOf(byte[] a, byte[] b, int from) {
        outer:
        for (int i = from; i <= a.length - b.length; i++) {
            for (int j = 0; j < b.length; j++) if (a[i + j] != b[j]) continue outer;
            return i;
        }
        return -1;
    }
}
