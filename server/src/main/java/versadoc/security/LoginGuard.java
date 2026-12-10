package versadoc.security;

import versadoc.db.Db;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.Locale;

/** Защита от подбора пароля: состояние блокировки хранится в общей базе данных. */
public final class LoginGuard {
    private final int maxAttempts;
    private final Duration lock;

    public LoginGuard(int maxAttempts, Duration lock) {
        this.maxAttempts = maxAttempts;
        this.lock = lock;
    }

    public boolean isLocked(Connection c, String email, Instant now) throws SQLException {
        String key = key(email);
        Timestamp timestamp = Timestamp.from(now);
        Db.update(c, "INSERT INTO login_guard_state (email_hash, failures, updated_at) VALUES (?, 0, ?) ON CONFLICT (email_hash) DO NOTHING",
                key, timestamp);
        Timestamp lockedUntil = Db.one(c, "SELECT locked_until FROM login_guard_state WHERE email_hash = ? FOR UPDATE",
                rs -> rs.getTimestamp(1), key);
        return lockedUntil != null && lockedUntil.toInstant().isAfter(now);
    }

    public void failure(Connection c, String email, Instant now) throws SQLException {
        Timestamp timestamp = Timestamp.from(now);
        Db.update(c, "UPDATE login_guard_state SET "
                        + "failures = CASE WHEN locked_until IS NOT NULL AND locked_until <= ? THEN 1 ELSE failures + 1 END, "
                        + "locked_until = CASE WHEN (CASE WHEN locked_until IS NOT NULL AND locked_until <= ? THEN 1 ELSE failures + 1 END) >= ? "
                        + "THEN ?::timestamptz + (?::bigint * INTERVAL '1 second') ELSE NULL END, updated_at = ? WHERE email_hash = ?",
                timestamp, timestamp, maxAttempts, timestamp, lock.toSeconds(), timestamp, key(email));
    }

    public void success(Connection c, String email, Instant now) throws SQLException {
        Db.update(c, "UPDATE login_guard_state SET failures = 0, locked_until = NULL, updated_at = ? WHERE email_hash = ?",
                Timestamp.from(now), key(email));
    }

    private static String key(String email) {
        String normalized = email == null ? "" : email.strip().toLowerCase(Locale.ROOT);
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(normalized.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 недоступен", e);
        }
    }
}
