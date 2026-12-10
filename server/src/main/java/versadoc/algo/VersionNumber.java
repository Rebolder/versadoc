package versadoc.algo;

/** Номер версии «основная.дополнительная». */
public record VersionNumber(int major, int minor) {
    public enum ChangeKind { MAJOR, MINOR }

    public VersionNumber {
        if (major < 1 || minor < 0) throw new IllegalArgumentException("Некорректный номер версии");
    }

    public static VersionNumber first() { return new VersionNumber(1, 0); }

    /** Существенные изменения увеличивают основной номер и сбрасывают дополнительный, редакционные – только дополнительный. */
    public VersionNumber next(ChangeKind kind) {
        return kind == ChangeKind.MAJOR ? new VersionNumber(major + 1, 0) : new VersionNumber(major, minor + 1);
    }

    @Override public String toString() { return major + "." + minor; }
}
