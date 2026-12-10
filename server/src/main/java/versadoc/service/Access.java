package versadoc.service;

import versadoc.db.Db;
import versadoc.web.ApiException;

import java.sql.Connection;
import java.sql.SQLException;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** Проверка прав: роль определяется при каждом запросе по таблице workspace_members (в токене роль не хранится). */
public final class Access {
    private final Db db;

    public Access(Db db) { this.db = db; }

    public static final String READER = "reader", AUTHOR = "author", ADMIN = "admin";

    /** Роли пользователя в пространстве (запрос Q8). */
    public static Set<String> rolesIn(Connection c, long userId, long workspaceId) throws SQLException {
        return new HashSet<>(Db.list(c, "SELECT r.code FROM workspace_members m JOIN roles r ON r.role_id = m.role_id WHERE m.user_id = ? AND m.workspace_id = ?",
                rs -> rs.getString(1), userId, workspaceId));
    }

    /** Пространства, в которых пользователь имеет хотя бы одну из ролей. */
    public static long[] workspacesWith(Connection c, long userId, String... roles) throws SQLException {
        List<Long> l = Db.list(c, "SELECT DISTINCT m.workspace_id FROM workspace_members m JOIN roles r ON r.role_id = m.role_id WHERE m.user_id = ? AND r.code = ANY(?::text[])",
                rs -> rs.getLong(1), userId, roles);
        return l.stream().mapToLong(Long::longValue).toArray();
    }

    public static boolean isAdmin(Connection c, long userId) throws SQLException {
        Boolean b = Db.one(c, "SELECT is_system_admin FROM users WHERE user_id = ? AND is_active", rs -> rs.getBoolean(1), userId);
        return Boolean.TRUE.equals(b);
    }

    public static void requireAdmin(Connection c, long userId) throws SQLException {
        if (!isAdmin(c, userId)) throw ApiException.forbidden("Требуется роль системного администратора");
    }

    public static boolean managesAnyWorkspace(Connection c, long userId) throws SQLException {
        Boolean b = Db.one(c, "SELECT EXISTS (SELECT 1 FROM workspace_members m JOIN roles r ON r.role_id = m.role_id WHERE m.user_id = ? AND r.code = 'admin')", rs -> rs.getBoolean(1), userId);
        return Boolean.TRUE.equals(b);
    }

    public static void requireWorkspaceAdmin(Connection c, long userId, long workspaceId) throws SQLException {
        if (!isAdmin(c, userId) && !rolesIn(c, userId, workspaceId).contains(ADMIN))
            throw ApiException.forbidden("Требуется роль администратора рабочего пространства");
    }

    /** Права на просмотр (читатель или автор) в пространстве документа; иначе документ для пользователя «не существует» (404). */
    public static Set<String> requireView(Connection c, long userId, long workspaceId) throws SQLException {
        Set<String> r = rolesIn(c, userId, workspaceId);
        if (!r.contains(READER) && !r.contains(AUTHOR) && !isAdmin(c, userId)) throw ApiException.notFound("Документ не найден или недоступен");
        return r;
    }

    public static void requireAuthor(Set<String> roles) {
        if (!roles.contains(AUTHOR)) throw ApiException.forbidden("Требуется роль «Автор» в пространстве документа");
    }

    public Db db() { return db; }
}
