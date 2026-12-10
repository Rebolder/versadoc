import versadoc.adapters.TextExtractor;
import versadoc.security.Jwt;
import versadoc.security.Passwords;
import versadoc.stub.LlmStub;
import versadoc.web.ApiException;
import versadoc.web.Multipart;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Base64;

/** Модульные тесты слоя безопасности и адаптеров (без внешних библиотек). */
public class UnitTests {
    static int passed = 0, failed = 0;
    static void check(String name, boolean ok) { if (ok) { passed++; System.out.println("PASS  " + name); } else { failed++; System.out.println("FAIL  " + name); } }

    public static void main(String[] a) throws Exception {
        Instant now = Instant.parse("2026-12-05T10:00:00Z");
        Jwt jwt = new Jwt("unit-test-secret-unit-test-secret-1234");
        String t = jwt.issue(7, "access", 1800, now);
        check("JWT: выданный токен проверяется", jwt.verify(t, "access", now.plusSeconds(10)).map(c -> c.userId() == 7).orElse(false));
        check("JWT: истёкший токен отклоняется", jwt.verify(t, "access", now.plusSeconds(1801)).isEmpty());
        check("JWT: токен другого типа отклоняется", jwt.verify(t, "refresh", now.plusSeconds(10)).isEmpty());
        check("JWT: чужой секрет отклоняется", new Jwt("another-secret-another-secret-12345").verify(t, "access", now).isEmpty());
        String[] p = t.split("\\.");
        check("JWT: изменённая нагрузка отклоняется", jwt.verify(p[0] + "." + Base64.getUrlEncoder().withoutPadding().encodeToString("{\"sub\":1,\"typ\":\"access\",\"exp\":9999999999}".getBytes()) + "." + p[2], "access", now).isEmpty());
        String none = Base64.getUrlEncoder().withoutPadding().encodeToString("{\"alg\":\"none\"}".getBytes());
        check("JWT: alg=none отклоняется", jwt.verify(none + "." + p[1] + ".", "access", now).isEmpty());
        check("JWT: мусор и пустая строка отклоняются", jwt.verify("abc", "access", now).isEmpty() && jwt.verify("", "access", now).isEmpty() && jwt.verify("a.b.c", "access", now).isEmpty());

        Passwords pw = new Passwords(4);
        String h = pw.hash("VersaDoc-2026");
        check("пароли: хеш не содержит пароль и отличается при повторе (соль)", !h.contains("VersaDoc") && !h.equals(pw.hash("VersaDoc-2026")));
        check("пароли: верный пароль проверяется, неверный отклоняется", pw.matches("VersaDoc-2026", h) && !pw.matches("versadoc-2026", h));
        check("пароли: повреждённый хеш не вызывает исключения", !pw.matches("x", "not-a-hash"));

        String b = "----b1";
        byte[] body = ("--" + b + "\r\nContent-Disposition: form-data; name=\"kind\"\r\n\r\nMAJOR\r\n--" + b + "\r\nContent-Disposition: form-data; name=\"file\"; filename=\"о.txt\"\r\nContent-Type: text/plain\r\n\r\nпривет\r\n--" + b + "--\r\n").getBytes(StandardCharsets.UTF_8);
        Multipart m = Multipart.parse("multipart/form-data; boundary=" + b, body);
        check("multipart: поле и файл разобраны", "MAJOR".equals(m.fields.get("kind")) && m.files.get("file") != null && new String(m.files.get("file").data(), StandardCharsets.UTF_8).equals("привет"));
        check("multipart: имя файла в UTF-8", "о.txt".equals(m.files.get("file").filename()));
        boolean rejected = false;
        try { Multipart.parse("multipart/form-data", body); } catch (ApiException e) { rejected = e.status == 400; }
        check("multipart: без boundary — 400", rejected);

        TextExtractor tx = new TextExtractor();
        var e1 = tx.extract("a.txt", "# 1. Раздел\nТекст".getBytes(StandardCharsets.UTF_8));
        check("извлечение: TXT в UTF-8", e1.kind() == TextExtractor.Kind.TEXT && e1.text().contains("Раздел"));
        boolean bad = false;
        try { tx.extract("a.pdf", "MZ\u0090binary".getBytes(StandardCharsets.ISO_8859_1)); } catch (ApiException e) { bad = e.status == 415; }
        check("извлечение: бинарные данные с расширением .pdf — 415", bad);
        boolean empty = false;
        try { tx.extract("a.txt", new byte[0]); } catch (ApiException e) { empty = e.status >= 400; }
        check("извлечение: пустой файл отклоняется", empty);
        boolean badUtf = false;
        try { tx.extract("a.txt", new byte[]{(byte) 0xff, (byte) 0xfe, (byte) 0x41, (byte) 0x00}); } catch (ApiException e) { badUtf = e.status >= 400; }
        check("извлечение: текст не в UTF-8 отклоняется", badUtf);

        float[] v1 = LlmStub.embed("Заявление на отпуск подаётся за 10 дней"), v2 = LlmStub.embed("За сколько дней подаётся заявление на отпуск"), v3 = LlmStub.embed("Резервное копирование серверов баз данных");
        check("имитатор: размерность 1024, вектор единичной длины", v1.length == 1024 && Math.abs(dot(v1, v1) - 1) < 1e-4);
        check("имитатор: детерминирован", java.util.Arrays.equals(v1, LlmStub.embed("Заявление на отпуск подаётся за 10 дней")));
        check("имитатор: близкие по словам тексты ближе, чем далёкие", dot(v1, v2) > dot(v1, v3) + 0.2);
        System.out.println("\nИтого: пройдено " + passed + ", не пройдено " + failed);
        if (failed > 0) System.exit(1);
    }
    static double dot(float[] a, float[] b) { double s = 0; for (int i = 0; i < a.length; i++) s += a[i] * b[i]; return s; }
}
