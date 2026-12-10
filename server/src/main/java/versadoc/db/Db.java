package versadoc.db;

import java.sql.*;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.TimeUnit;

/** Небольшой пул соединений JDBC и помощники для транзакций и параметризованных запросов (SQL всегда с параметрами). */
public final class Db implements AutoCloseable {
    public interface RowMapper<T> { T map(ResultSet rs) throws SQLException; }
    public interface TxBody<T> { T run(Connection c) throws Exception; }

    private final String url, user, password;
    private final java.util.concurrent.Semaphore permits;
    private final java.util.concurrent.ConcurrentLinkedDeque<Connection> pool = new java.util.concurrent.ConcurrentLinkedDeque<>();

    public Db(String url, String user, String password, int size) {
        this.url = url; this.user = user; this.password = password;
        this.permits = new java.util.concurrent.Semaphore(size);
    }

    /** Берёт соединение из пула (число одновременных соединений ограничено); недействительные создаются заново. */
    private Connection acquire() throws SQLException {
        try {
            if (!permits.tryAcquire(10, TimeUnit.SECONDS)) throw new SQLException("Нет свободных соединений с базой данных");
        } catch (InterruptedException e) { Thread.currentThread().interrupt(); throw new SQLException(e); }
        try {
            Connection c = pool.pollFirst();
            if (c == null || c.isClosed() || !c.isValid(2)) c = DriverManager.getConnection(url, user, password);
            return c;
        } catch (SQLException e) { permits.release(); throw e; }
    }

    private void release(Connection c) {
        try { if (!c.isClosed()) { c.setAutoCommit(true); pool.addFirst(c); } } catch (SQLException ignored) { /* соединение будет создано заново */ }
        permits.release();
    }

    /** Выполняет тело в одной транзакции: фиксация при успехе, откат при любом исключении. */
    public <T> T tx(TxBody<T> body) {
        Connection c = null;
        try {
            c = acquire();
            c.setAutoCommit(false);
            try {
                T r = body.run(c);
                c.commit();
                return r;
            } catch (Throwable e) {
                try { c.rollback(); } catch (SQLException ignored) { /* ничего */ }
                throw e;
            }
        } catch (RuntimeException e) { throw e; }
        catch (SQLException e) { throw new DbException(e); }
        catch (Exception e) { throw new RuntimeException(e); }
        finally { if (c != null) release(c); }
    }

    public static class DbException extends RuntimeException {
        public final String sqlState;
        public DbException(SQLException e) { super(e.getMessage(), e); this.sqlState = e.getSQLState(); }
    }

    // ───── помощники (используются внутри tx) ─────
    private static void bind(PreparedStatement ps, Object[] p) throws SQLException {
        for (int i = 0; i < p.length; i++) {
            Object v = p[i];
            if (v instanceof java.time.LocalDate d) ps.setObject(i + 1, d);
            else if (v instanceof Timestamp t) ps.setTimestamp(i + 1, t);
            else if (v instanceof long[] arr) ps.setArray(i + 1, ps.getConnection().createArrayOf("bigint", java.util.Arrays.stream(arr).boxed().toArray()));
            else ps.setObject(i + 1, v);
        }
    }

    public static <T> List<T> list(Connection c, String sql, RowMapper<T> m, Object... p) throws SQLException {
        try (PreparedStatement ps = c.prepareStatement(sql)) {
            bind(ps, p);
            try (ResultSet rs = ps.executeQuery()) {
                List<T> out = new ArrayList<>();
                while (rs.next()) out.add(m.map(rs));
                return out;
            }
        }
    }

    public static <T> T one(Connection c, String sql, RowMapper<T> m, Object... p) throws SQLException {
        List<T> l = list(c, sql, m, p);
        return l.isEmpty() ? null : l.get(0);
    }

    public static int update(Connection c, String sql, Object... p) throws SQLException {
        try (PreparedStatement ps = c.prepareStatement(sql)) { bind(ps, p); return ps.executeUpdate(); }
    }

    /** INSERT ... RETURNING первого столбца (идентификатор). */
    public static long insertReturning(Connection c, String sql, Object... p) throws SQLException {
        Long id = one(c, sql, rs -> rs.getLong(1), p);
        return id == null ? -1 : id;
    }

    public static Long nullableLong(ResultSet rs, String col) throws SQLException {
        long v = rs.getLong(col);
        return rs.wasNull() ? null : v;
    }

    @Override public void close() {
        pool.forEach(c -> { try { c.close(); } catch (SQLException ignored) { /* ничего */ } });
    }
}
