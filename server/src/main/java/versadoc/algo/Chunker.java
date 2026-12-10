package versadoc.algo;

import java.util.ArrayList;
import java.util.List;

/** Алгоритм 2 (часть 2). Разбиение текста опубликованной версии на фрагменты для индексации. */
public final class Chunker {
    public record Chunk(int ordinal, String sectionTitle, String text) {}

    private final int maxChars;
    private final int overlap;

    public Chunker(int maxChars, int overlap) {
        if (maxChars < 100 || overlap < 0 || overlap >= maxChars / 2) throw new IllegalArgumentException("Параметры разбиения");
        this.maxChars = maxChars;
        this.overlap = overlap;
    }

    public List<Chunk> split(String text) {
        List<Chunk> out = new ArrayList<>();
        for (SectionDiff.Section s : SectionDiff.parse(text)) {
            List<String> pieces = new ArrayList<>();
            for (String p : s.paragraphs()) pieces.addAll(cut(p));
            StringBuilder cur = new StringBuilder();
            int base = 0;                       // длина перекрытия в начале текущего фрагмента
            for (String piece : pieces) {
                if (cur.length() > 0 && cur.length() + 1 + piece.length() > maxChars) {
                    if (cur.length() > base) {
                        out.add(new Chunk(out.size() + 1, s.title(), cur.toString()));
                        String tail = tail(cur.toString());
                        cur = new StringBuilder(tail);
                        base = tail.length();
                    } else {                    // одно перекрытие без нового текста: отбрасываем его
                        cur = new StringBuilder();
                        base = 0;
                    }
                    if (cur.length() > 0 && cur.length() + 1 + piece.length() > maxChars) {
                        cur = new StringBuilder();
                        base = 0;
                    }
                }
                if (cur.length() > 0) cur.append('\n');
                cur.append(piece);
            }
            if (cur.length() > base) out.add(new Chunk(out.size() + 1, s.title(), cur.toString()));
        }
        return out;
    }

    /** Абзац длиннее предела режется по предложениям, а предложение длиннее предела – по словам. */
    private List<String> cut(String paragraph) {
        if (paragraph.length() <= maxChars) return List.of(paragraph);
        List<String> out = new ArrayList<>();
        StringBuilder cur = new StringBuilder();
        for (String sentence : paragraph.split("(?<=[.!?;])\\s+")) {
            for (String part : hardSplit(sentence)) {
                if (cur.length() > 0 && cur.length() + 1 + part.length() > maxChars) {
                    out.add(cur.toString());
                    cur = new StringBuilder();
                }
                if (cur.length() > 0) cur.append(' ');
                cur.append(part);
            }
        }
        if (cur.length() > 0) out.add(cur.toString());
        return out;
    }

    private List<String> hardSplit(String sentence) {
        if (sentence.length() <= maxChars) return List.of(sentence);
        List<String> out = new ArrayList<>();
        StringBuilder cur = new StringBuilder();
        for (String w : sentence.split("\\s+")) {
            if (cur.length() > 0 && cur.length() + 1 + w.length() > maxChars) {
                out.add(cur.toString());
                cur = new StringBuilder();
            }
            if (cur.length() > 0) cur.append(' ');
            cur.append(w);
        }
        if (cur.length() > 0) out.add(cur.toString());
        return out;
    }

    /** Хвост фрагмента (по границе слова) для перекрытия со следующим фрагментом того же раздела. */
    private String tail(String s) {
        if (overlap == 0 || s.length() <= overlap) return overlap == 0 ? "" : s;
        String t = s.substring(s.length() - overlap);
        int sp = t.indexOf(' ');
        return sp >= 0 ? t.substring(sp + 1) : t;
    }
}
