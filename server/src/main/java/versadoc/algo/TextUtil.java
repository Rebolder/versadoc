package versadoc.algo;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.text.Normalizer;
import java.util.HexFormat;

/** Нормализация текста версии и вычисление хеша содержимого. */
public final class TextUtil {
    private TextUtil() {}

    /** Приводит текст к каноническому виду: NFC, переводы строк «\n», без BOM, без пробелов в конце строк и по краям. */
    public static String normalize(String text) {
        if (text == null) return "";
        String t = text.replace("\uFEFF", "").replace("\r\n", "\n").replace('\r', '\n');
        t = Normalizer.normalize(t, Normalizer.Form.NFC);
        StringBuilder sb = new StringBuilder(t.length());
        for (String line : t.split("\n", -1)) {
            sb.append(line.stripTrailing()).append('\n');
        }
        return sb.toString().strip();
    }

    /** SHA-256 нормализованного текста в виде 64 шестнадцатеричных символов. */
    public static String sha256Hex(String normalized) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(md.digest(normalized.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
