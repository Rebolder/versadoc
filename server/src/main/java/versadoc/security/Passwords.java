package versadoc.security;

import org.mindrot.jbcrypt.BCrypt;

/** Хранение паролей только в виде хеша BCrypt с индивидуальной солью. */
public final class Passwords {
    private final int cost;

    public Passwords(int cost) { this.cost = cost; }

    public String hash(String password) { return BCrypt.hashpw(password, BCrypt.gensalt(cost)); }

    public boolean matches(String password, String hash) {
        try { return BCrypt.checkpw(password, hash); }
        catch (IllegalArgumentException e) { return false; }
    }
}
