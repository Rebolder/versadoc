package versadoc;

import java.nio.file.Path;
import java.util.Map;

/** Конфигурация развёртывания: все параметры задаются переменными окружения (без перекомпиляции). */
public final class Config {
    private final Map<String, String> env;

    public Config(Map<String, String> env) { this.env = env; }

    public static Config fromEnvironment() { return new Config(System.getenv()); }

    public String str(String key, String def) {
        String v = env.get(key);
        return v == null || v.isBlank() ? def : v.strip();
    }
    public int integer(String key, int def) { return Integer.parseInt(str(key, String.valueOf(def))); }
    public double real(String key, double def) { return Double.parseDouble(str(key, String.valueOf(def))); }
    public boolean bool(String key, boolean def) { return Boolean.parseBoolean(str(key, String.valueOf(def))); }

    public int port() { return integer("VERSADOC_PORT", 8080); }
    public String dbUrl() { return str("DB_URL", "jdbc:postgresql://127.0.0.1:5432/versadoc"); }
    public String dbUser() { return str("DB_USER", "versadoc"); }
    public String dbPassword() { return str("DB_PASSWORD", "versadoc"); }
    public int dbPool() { return integer("DB_POOL", 10); }
    public Path migrationsDir() { return Path.of(str("MIGRATIONS_DIR", "db/migration")); }
    public Path filesDir() { return Path.of(str("FILES_DIR", "data/files")); }
    public Path staticDir() { return Path.of(str("STATIC_DIR", "web/dist")); }

    public String jwtSecret() {
        String s = str("JWT_SECRET", "");
        if (s.length() < 32) throw new IllegalStateException("JWT_SECRET должен содержать не менее 32 символов");
        return s;
    }
    public int accessTtlSeconds() { return integer("ACCESS_TTL_SECONDS", 1800); }
    public int refreshTtlSeconds() { return integer("REFRESH_TTL_SECONDS", 8 * 3600); }
    public int bcryptCost() { return integer("BCRYPT_COST", 12); }
    public int loginMaxAttempts() { return integer("LOGIN_MAX_ATTEMPTS", 5); }
    public int loginLockMinutes() { return integer("LOGIN_LOCK_MINUTES", 15); }
    public int assistantRatePerMinute() { return integer("ASSISTANT_RATE_PER_MIN", 20); }
    public int maxUploadMb() { return integer("MAX_UPLOAD_MB", 20); }

    public String llmUrl() { return str("LLM_URL", "http://127.0.0.1:9090"); }
    public String llmApiKey() { return str("LLM_API_KEY", ""); }
    public String embeddingModel() { return str("EMBEDDING_MODEL", "stub-embedding-1024"); }
    public String chatModel() { return str("CHAT_MODEL", "stub-chat"); }
    public int dimension() { return integer("EMBEDDING_DIM", 1024); }

    public int chunkSize() { return integer("RAG_CHUNK_SIZE", 1000); }
    public int chunkOverlap() { return integer("RAG_CHUNK_OVERLAP", 100); }
    public int topK() { return integer("RAG_TOP_K", 5); }
    public double minScore() { return real("RAG_MIN_SCORE", 0.45); }
    public int contextLimit() { return integer("RAG_CONTEXT_LIMIT", 6000); }
    public int workerIntervalSeconds() { return integer("WORKER_INTERVAL_SECONDS", 5); }

    public String smtpHost() { return str("SMTP_HOST", ""); }
    public int smtpPort() { return integer("SMTP_PORT", 587); }
    public String smtpUser() { return str("SMTP_USER", ""); }
    public String smtpPassword() { return str("SMTP_PASSWORD", ""); }
    public boolean smtpStartTls() { return bool("SMTP_STARTTLS", true); }
    public String mailFrom() { return str("MAIL_FROM", "versadoc@example.org"); }
    public String publicUrl() { return str("PUBLIC_URL", "http://localhost:8080"); }

    public String adminEmail() { return str("ADMIN_EMAIL", ""); }
    public String adminPassword() { return str("ADMIN_PASSWORD", ""); }
}
