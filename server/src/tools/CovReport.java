import org.jacoco.core.analysis.*;
import org.jacoco.core.tools.ExecFileLoader;
import java.io.File;
import java.util.*;

/** Сводка покрытия по пакетам и классам из файла jacoco.exec. */
public class CovReport {
    public static void main(String[] a) throws Exception {
        ExecFileLoader l = new ExecFileLoader(); l.load(new File(a[0]));
        CoverageBuilder cb = new CoverageBuilder();
        Analyzer an = new Analyzer(l.getExecutionDataStore(), cb); an.analyzeAll(new File(a[1]));
        Map<String, int[]> pk = new TreeMap<>(); int[] tot = new int[6];
        for (IClassCoverage c : cb.getClasses()) {
            if (c.getName().contains("/tools/")) continue;
            String p = c.getPackageName().replace('/', '.');
            int[] x = pk.computeIfAbsent(p, k -> new int[6]);
            int[] v = {c.getLineCounter().getCoveredCount(), c.getLineCounter().getTotalCount(), c.getBranchCounter().getCoveredCount(), c.getBranchCounter().getTotalCount(), c.getMethodCounter().getCoveredCount(), c.getMethodCounter().getTotalCount()};
            for (int i = 0; i < 6; i++) { x[i] += v[i]; tot[i] += v[i]; }
        }
        System.out.printf("%-26s %14s %14s %14s%n", "Пакет", "Строки", "Ветви", "Методы");
        for (var e : pk.entrySet()) row(e.getKey(), e.getValue());
        row("ВСЕГО", tot);
    }
    static void row(String n, int[] x) {
        System.out.printf("%-26s %5d/%-5d %3.0f%% %5d/%-5d %3.0f%% %5d/%-5d %3.0f%%%n", n, x[0], x[1], pct(x[0], x[1]), x[2], x[3], pct(x[2], x[3]), x[4], x[5], pct(x[4], x[5]));
    }
    static double pct(int c, int t) { return t == 0 ? 0 : 100.0 * c / t; }
}
