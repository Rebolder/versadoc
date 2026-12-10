package versadoc.adapters;

import jakarta.mail.*;
import jakarta.mail.internet.InternetAddress;
import jakarta.mail.internet.MimeMessage;
import versadoc.Config;

import java.util.Properties;

/** Порт отправки писем и его реализация по SMTP (STARTTLS). Если SMTP_HOST не задан, отправка отключена. */
public interface MailSender {
    void send(String to, String subject, String text) throws MailException;

    class MailException extends Exception {
        public MailException(String m, Throwable cause) { super(m, cause); }
    }

    boolean enabled();

    static MailSender create(Config cfg) {
        if (cfg.smtpHost().isEmpty()) {
            return new MailSender() {
                public void send(String to, String subject, String text) { /* отправка отключена */ }
                public boolean enabled() { return false; }
            };
        }
        return new Smtp(cfg);
    }

    final class Smtp implements MailSender {
        private final Config cfg;
        Smtp(Config cfg) { this.cfg = cfg; }

        public boolean enabled() { return true; }

        public void send(String to, String subject, String text) throws MailException {
            Properties p = new Properties();
            p.put("mail.smtp.host", cfg.smtpHost());
            p.put("mail.smtp.port", String.valueOf(cfg.smtpPort()));
            p.put("mail.smtp.starttls.enable", String.valueOf(cfg.smtpStartTls()));
            p.put("mail.smtp.connectiontimeout", "5000");
            p.put("mail.smtp.timeout", "10000");
            boolean auth = !cfg.smtpUser().isEmpty();
            p.put("mail.smtp.auth", String.valueOf(auth));
            Session session = auth
                    ? Session.getInstance(p, new Authenticator() {
                        protected PasswordAuthentication getPasswordAuthentication() { return new PasswordAuthentication(cfg.smtpUser(), cfg.smtpPassword()); }
                    })
                    : Session.getInstance(p);
            try {
                MimeMessage m = new MimeMessage(session);
                m.setFrom(new InternetAddress(cfg.mailFrom()));
                m.setRecipient(Message.RecipientType.TO, new InternetAddress(to));
                m.setSubject(subject, "UTF-8");
                m.setText(text, "UTF-8");
                Transport.send(m);
            } catch (MessagingException e) {
                throw new MailException("Не удалось отправить письмо: " + e.getClass().getSimpleName(), e);
            }
        }
    }
}
