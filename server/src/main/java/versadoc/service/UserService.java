package versadoc.service;

import com.fasterxml.jackson.databind.JsonNode;
import versadoc.Config;
import versadoc.db.Db;
import versadoc.security.Jwt;
import versadoc.security.LoginGuard;
import versadoc.security.Passwords;
import versadoc.web.ApiException;
import versadoc.web.Http.Principal;

import java.sql.Connection;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.util.*;

/** Аутентификация (вход, обновление токена), профиль и управление пользователями и ролями. */
public final class UserService {
    private final Db db;
    private final Jwt jwt;
    private final Passwords passwords;
    private final LoginGuard guard;
    private final Config cfg;

    public UserService(Db db, Config cfg) {
        this.db = db;
        this.cfg = cfg;
        this.jwt = new Jwt(cfg.jwtSecret());
        this.passwords = new Passwords(cfg.bcryptCost());
        this.guard = new LoginGuard(cfg.loginMaxAttempts(), Duration.ofMinutes(cfg.loginLockMinutes()));
    }

    public Passwords passwords() { return passwords; }

    private static final java.util.regex.Pattern EMAIL = java.util.regex.Pattern.compile("^[^@\\s]+@[^@\\s]+$");

    private static String text(JsonNode n, String field, int min, int max) {
        JsonNode v = n.get(field);
        if (v == null || !v.isTextual()) throw ApiException.badRequest("Поле " + field + " обязательно").field(field, "Обязательное поле");
        String s = v.asText().strip();
        if (s.length() < min || s.length() > max) throw ApiException.badRequest("Поле " + field + ": длина должна быть от " + min + " до " + max).field(field, "Длина от " + min + " до " + max);
        return s;
    }

    // ───── вход ─────
    public Map<String, Object> login(JsonNode body) {
        String email = text(body, "email", 3, 200);
        JsonNode pw = body.get("password");
        if (pw == null || !pw.isTextual() || pw.asText().isEmpty()) throw ApiException.badRequest("Введите пароль").field("password", "Обязательное поле");
        String password = pw.asText();
        Instant now = Instant.now();
        return db.tx(c -> {
            if (guard.isLocked(c, email, now))
                throw new ApiException(429, "too-many-attempts", "Слишком много попыток входа", "Вход заблокирован на " + cfg.loginLockMinutes() + " минут");
            record U(long id, String hash, boolean active) {}
            U u = Db.one(c, "SELECT user_id, password_hash, is_active FROM users WHERE lower(email) = lower(?)", rs -> new U(rs.getLong(1), rs.getString(2), rs.getBoolean(3)), email);
            // сообщение одинаково для неверного адреса и неверного пароля
            if (u == null || !passwords.matches(password, u.hash)) {
                guard.failure(c, email, now);
                Audit.log(c, u == null ? null : u.id, "LOGIN_FAILED", "user", u == null ? null : u.id, null);
                c.commit();
                throw ApiException.unauthorized("Неверный адрес электронной почты или пароль");
            }
            if (!u.active) throw ApiException.forbidden("Учётная запись заблокирована");
            guard.success(c, email, now);
            Audit.log(c, u.id, "LOGIN", "user", u.id, null);
            return tokens(u.id, now);
        });
    }

    private Map<String, Object> tokens(long userId, Instant now) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("accessToken", jwt.issue(userId, "access", cfg.accessTtlSeconds(), now));
        m.put("refreshToken", jwt.issue(userId, "refresh", cfg.refreshTtlSeconds(), now));
        m.put("expiresIn", cfg.accessTtlSeconds());
        return m;
    }

    public Map<String, Object> refresh(JsonNode body) {
        JsonNode t = body.get("refreshToken");
        if (t == null || !t.isTextual()) throw ApiException.unauthorized("Токен обновления недействителен");
        Jwt.Claims cl = jwt.verify(t.asText(), "refresh", Instant.now()).orElseThrow(() -> ApiException.unauthorized("Токен обновления недействителен"));
        Boolean active = db.tx(c -> Db.one(c, "SELECT is_active FROM users WHERE user_id = ?", rs -> rs.getBoolean(1), cl.userId()));
        if (!Boolean.TRUE.equals(active)) throw ApiException.unauthorized("Токен обновления недействителен");
        return tokens(cl.userId(), Instant.now());
    }

    /** Проверка токена доступа и актуального состояния учётной записи (заблокированный пользователь теряет доступ сразу). */
    public Principal authenticate(String token) {
        Jwt.Claims cl = jwt.verify(token, "access", Instant.now()).orElseThrow(() -> ApiException.unauthorized("Токен недействителен или просрочен"));
        Principal p = db.tx(c -> Db.one(c, "SELECT user_id, email, full_name FROM users WHERE user_id = ? AND is_active", rs -> new Principal(rs.getLong(1), rs.getString(2), rs.getString(3)), cl.userId()));
        if (p == null) throw ApiException.unauthorized("Учётная запись недоступна");
        return p;
    }

    // ───── профиль ─────
    public Map<String, Object> userInfo(Connection c, long userId) throws SQLException {
        Map<String, Object> u = Db.one(c, "SELECT user_id, email, full_name, is_active, is_system_admin FROM users WHERE user_id = ?", rs -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("userId", rs.getLong(1)); m.put("email", rs.getString(2)); m.put("fullName", rs.getString(3)); m.put("active", rs.getBoolean(4));
            m.put("systemAdmin", rs.getBoolean(5));
            return m;
        }, userId);
        if (u == null) throw ApiException.notFound("Пользователь не найден");
        u.put("memberships", memberships(c, userId));
        return u;
    }

    private static List<Map<String, Object>> memberships(Connection c, long userId) throws SQLException {
        Map<Long, Map<String, Object>> by = new LinkedHashMap<>();
        Db.list(c, "SELECT w.workspace_id, w.name, w.description, r.code FROM workspace_members m JOIN workspaces w ON w.workspace_id = m.workspace_id JOIN roles r ON r.role_id = m.role_id WHERE m.user_id = ? ORDER BY w.name, r.role_id",
                rs -> { Map<String, Object> m = by.computeIfAbsent(rs.getLong(1), k -> {
                    Map<String, Object> x = new LinkedHashMap<>();
                    try { x.put("workspaceId", rs.getLong(1)); x.put("workspace", rs.getString(2)); x.put("description", rs.getString(3)); } catch (SQLException e) { throw new IllegalStateException(e); }
                    x.put("roles", new ArrayList<String>());
                    return x; });
                    @SuppressWarnings("unchecked") List<String> roles = (List<String>) m.get("roles");
                    roles.add(rs.getString(4).toUpperCase());
                    return null; }, userId);
        return new ArrayList<>(by.values());
    }

    public Map<String, Object> me(Principal p) { return db.tx(c -> userInfo(c, p.userId())); }

    // ───── администрирование пользователей ─────
    public List<Map<String, Object>> list(Principal p, String q) {
        return db.tx(c -> {
            boolean systemAdmin = Access.isAdmin(c, p.userId());
            if (!systemAdmin && !Access.managesAnyWorkspace(c, p.userId())) Access.requireAdmin(c, p.userId());
            String like = q == null || q.isBlank() ? null : "%" + q.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%";
            List<Long> ids = Db.list(c, "SELECT u.user_id FROM users u WHERE (?::text IS NULL OR u.full_name ILIKE ? OR u.email ILIKE ?) AND (?::boolean OR EXISTS (SELECT 1 FROM workspace_members mine JOIN roles mr ON mr.role_id = mine.role_id JOIN workspace_members target ON target.workspace_id = mine.workspace_id WHERE mine.user_id = ? AND mr.code = 'admin' AND target.user_id = u.user_id)) ORDER BY u.full_name",
                    rs -> rs.getLong(1), like, like, like, systemAdmin, p.userId());
            List<Map<String, Object>> out = new ArrayList<>();
            Set<Long> visibleWorkspaceIds = systemAdmin ? null : new HashSet<>(Db.list(c, "SELECT DISTINCT m.workspace_id FROM workspace_members m JOIN roles r ON r.role_id = m.role_id WHERE m.user_id = ? AND r.code = 'admin'", rs -> rs.getLong(1), p.userId()));
            for (long id : ids) {
                Map<String, Object> info = userInfo(c, id);
                if (visibleWorkspaceIds != null) {
                    @SuppressWarnings("unchecked") List<Map<String, Object>> memberships = (List<Map<String, Object>>) info.get("memberships");
                    memberships.removeIf(m -> !visibleWorkspaceIds.contains(((Number) m.get("workspaceId")).longValue()));
                }
                out.add(info);
            }
            return out;
        });
    }

    public Map<String, Object> create(Principal p, JsonNode b) {
        String email = text(b, "email", 3, 200), name = text(b, "fullName", 1, 200);
        JsonNode pw = b.get("password");
        if (!EMAIL.matcher(email).matches()) throw ApiException.badRequest("Некорректный адрес электронной почты").field("email", "Пример: user@example.org");
        if (pw == null || !pw.isTextual() || pw.asText().length() < 8 || pw.asText().length() > 128)
            throw ApiException.badRequest("Пароль должен содержать от 8 до 128 знаков").field("password", "От 8 до 128 знаков");
        String hash = passwords.hash(pw.asText());
        return db.tx(c -> {
            Access.requireAdmin(c, p.userId());
            if (Boolean.TRUE.equals(Db.one(c, "SELECT EXISTS (SELECT 1 FROM users WHERE lower(email) = lower(?))", rs -> rs.getBoolean(1), email)))
                throw ApiException.conflict("duplicate-email", "Адрес уже используется", "Пользователь с таким адресом электронной почты уже существует");
            long id = Db.insertReturning(c, "INSERT INTO users (email, full_name, password_hash) VALUES (?, ?, ?) RETURNING user_id", email, name, hash);
            Audit.log(c, p.userId(), "USER_CREATED", "user", id, null);
            return userInfo(c, id);
        });
    }

    public Map<String, Object> update(Principal p, long userId, JsonNode b) {
        return db.tx(c -> {
            Access.requireAdmin(c, p.userId());
            if (Db.one(c, "SELECT 1 FROM users WHERE user_id = ?", rs -> 1, userId) == null) throw ApiException.notFound("Пользователь не найден");
            Map<String, Object> det = new LinkedHashMap<>();
            if (b.has("fullName")) { String n = text(b, "fullName", 1, 200); Db.update(c, "UPDATE users SET full_name = ? WHERE user_id = ?", n, userId); det.put("fullName", n); }
            if (b.has("active")) {
                if (!b.get("active").isBoolean()) throw ApiException.badRequest("Поле active должно быть логическим").field("active", "true или false");
                boolean act = b.get("active").asBoolean();
                if (!act && userId == p.userId()) throw ApiException.badRequest("Нельзя заблокировать собственную учётную запись");
                Db.update(c, "UPDATE users SET is_active = ? WHERE user_id = ?", act, userId);
                det.put("active", act);
            }
            Audit.log(c, p.userId(), "USER_UPDATED", "user", userId, det);
            return userInfo(c, userId);
        });
    }

    /** Назначение набора ролей пользователя в пространстве: прежние роли заменяются новыми в одной транзакции. */
    public void setRoles(Principal p, long workspaceId, long userId, JsonNode b) {
        JsonNode roles = b.get("roles");
        if (roles == null || !roles.isArray()) throw ApiException.badRequest("Поле roles должно быть массивом").field("roles", "Массив ролей");
        Set<String> codes = new LinkedHashSet<>();
        for (JsonNode r : roles) {
            String code = r.asText("").toLowerCase();
            if (!Set.of("reader", "author", "admin").contains(code)) throw ApiException.badRequest("Неизвестная роль: " + r.asText()).field("roles", "READER, AUTHOR или ADMIN");
            codes.add(code);
        }
        db.tx(c -> {
            Access.requireWorkspaceAdmin(c, p.userId(), workspaceId);
            if (Db.one(c, "SELECT 1 FROM workspaces WHERE workspace_id = ?", rs -> 1, workspaceId) == null) throw ApiException.notFound("Пространство не найдено");
            if (Db.one(c, "SELECT 1 FROM users WHERE user_id = ?", rs -> 1, userId) == null) throw ApiException.notFound("Пользователь не найден");
            if (!codes.contains("admin") && Access.rolesIn(c, userId, workspaceId).contains("admin")) {
                // нельзя оставить систему без администратора
                long remaining = Db.one(c, "SELECT count(*) FROM workspace_members m JOIN roles r ON r.role_id = m.role_id WHERE r.code = 'admin' AND m.workspace_id = ? AND m.user_id <> ?",
                        rs -> rs.getLong(1), workspaceId, userId);
                if (remaining == 0) throw ApiException.badRequest("Нельзя снять роль единственного администратора");
            }
            Db.update(c, "DELETE FROM workspace_members WHERE workspace_id = ? AND user_id = ?", workspaceId, userId);
            for (String code : codes)
                Db.update(c, "INSERT INTO workspace_members (workspace_id, user_id, role_id) SELECT ?, ?, role_id FROM roles WHERE code = ?", workspaceId, userId, code);
            Map<String, Object> det = new LinkedHashMap<>();
            det.put("workspaceId", workspaceId); det.put("roles", codes);
            Audit.log(c, p.userId(), "ROLES_ASSIGNED", "user", userId, det);
            return null;
        });
    }

    /** Первый запуск: если пользователей нет, создаётся администратор из ADMIN_EMAIL и ADMIN_PASSWORD и служебное пространство. */
    public boolean bootstrapAdmin() {
        if (cfg.adminEmail().isEmpty() || cfg.adminPassword().length() < 8) return false;
        return db.tx(c -> {
            long n = Db.one(c, "SELECT count(*) FROM users", rs -> rs.getLong(1));
            if (n > 0) return false;
            long uid = Db.insertReturning(c, "INSERT INTO users (email, full_name, password_hash, is_system_admin) VALUES (?, ?, ?, true) RETURNING user_id", cfg.adminEmail(), "Администратор", passwords.hash(cfg.adminPassword()));
            long ws = Db.insertReturning(c, "INSERT INTO workspaces (name, description) VALUES ('Администрирование', 'Служебное пространство администраторов') RETURNING workspace_id");
            Db.update(c, "INSERT INTO workspace_members (workspace_id, user_id, role_id) SELECT ?, ?, role_id FROM roles WHERE code = 'admin'", ws, uid);
            Audit.log(c, null, "BOOTSTRAP_ADMIN", "user", uid, null);
            return true;
        });
    }
}
