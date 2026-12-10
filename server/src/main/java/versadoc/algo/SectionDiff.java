package versadoc.algo;

import java.util.*;
import java.util.regex.Pattern;

/** Разбор текста на разделы и сравнение двух версий по разделам и предложениям. */
public final class SectionDiff {
    private SectionDiff() {}

    public static final String PREAMBLE = "(без заголовка)";
    private static final Pattern HEADING = Pattern.compile("^(#{1,6}\\s+\\S.*|\\d+(\\.\\d+)*\\.?\\s+\\p{Lu}.*)$");

    public record Section(String title, List<String> paragraphs) {}
    public enum Kind { ADDED, REMOVED, CHANGED, UNCHANGED }
    public record SectionChange(String title, Kind kind, List<String> added, List<String> removed) {}

    /** Раздел начинается строкой-заголовком («# Заголовок» или «1.2. Заголовок»); абзацы – непустые строки. */
    public static List<Section> parse(String text) {
        List<Section> out = new ArrayList<>();
        String title = PREAMBLE;
        List<String> cur = new ArrayList<>();
        boolean any = false;
        for (String raw : TextUtil.normalize(text).split("\n")) {
            String line = raw.strip();
            if (line.isEmpty()) continue;
            if (HEADING.matcher(line).matches()) {
                if (any || !cur.isEmpty()) out.add(new Section(title, cur));
                title = line.replaceFirst("^#{1,6}\\s+", "");
                cur = new ArrayList<>();
                any = true;
            } else {
                cur.add(line);
            }
        }
        if (any || !cur.isEmpty()) out.add(new Section(title, cur));
        return out;
    }

    /** Список предложений раздела: единица сравнения. */
    static List<String> sentences(Section s) {
        List<String> out = new ArrayList<>();
        for (String p : s.paragraphs()) {
            for (String part : p.split("(?<=[.!?;])\\s+")) {
                if (!part.isBlank()) out.add(part.strip());
            }
        }
        return out;
    }

    public static List<SectionChange> compare(String oldText, String newText) {
        Map<String, Section> a = index(parse(oldText)), b = index(parse(newText));
        List<SectionChange> out = new ArrayList<>();
        for (Section s : b.values()) {
            Section o = a.get(s.title());
            if (o == null) {
                out.add(new SectionChange(s.title(), Kind.ADDED, sentences(s), List.of()));
                continue;
            }
            List<String> x = sentences(o), y = sentences(s);
            if (x.equals(y)) {
                out.add(new SectionChange(s.title(), Kind.UNCHANGED, List.of(), List.of()));
            } else {
                List<String> added = new ArrayList<>(), removed = new ArrayList<>();
                diff(x, y, added, removed);
                out.add(new SectionChange(s.title(), Kind.CHANGED, added, removed));
            }
        }
        for (Section o : a.values()) {
            if (!b.containsKey(o.title())) out.add(new SectionChange(o.title(), Kind.REMOVED, List.of(), sentences(o)));
        }
        return out;
    }

    private static Map<String, Section> index(List<Section> sections) {
        Map<String, Section> m = new LinkedHashMap<>();
        for (Section s : sections) m.merge(s.title(), s, (p, q) -> {
            List<String> all = new ArrayList<>(p.paragraphs());
            all.addAll(q.paragraphs());
            return new Section(p.title(), all);
        });
        return m;
    }

    /** Разность последовательностей через наибольшую общую подпоследовательность (LCS). */
    static void diff(List<String> x, List<String> y, List<String> added, List<String> removed) {
        int n = x.size(), m = y.size();
        int[][] l = new int[n + 1][m + 1];
        for (int i = n - 1; i >= 0; i--)
            for (int j = m - 1; j >= 0; j--)
                l[i][j] = x.get(i).equals(y.get(j)) ? l[i + 1][j + 1] + 1 : Math.max(l[i + 1][j], l[i][j + 1]);
        int i = 0, j = 0;
        while (i < n && j < m) {
            if (x.get(i).equals(y.get(j))) { i++; j++; }
            else if (l[i + 1][j] >= l[i][j + 1]) removed.add(x.get(i++));
            else added.add(y.get(j++));
        }
        while (i < n) removed.add(x.get(i++));
        while (j < m) added.add(y.get(j++));
    }

    /** Текстовое представление изменений для запроса к языковой модели (формирование сводки). */
    public static String describe(List<SectionChange> changes) {
        StringBuilder sb = new StringBuilder();
        for (SectionChange c : changes) {
            if (c.kind() == Kind.UNCHANGED) continue;
            sb.append("Раздел «").append(c.title()).append("» – ").append(switch (c.kind()) {
                case ADDED -> "добавлен";
                case REMOVED -> "удалён";
                default -> "изменён";
            }).append('\n');
            c.removed().forEach(s -> sb.append("  - ").append(s).append('\n'));
            c.added().forEach(s -> sb.append("  + ").append(s).append('\n'));
        }
        return sb.toString();
    }
}
