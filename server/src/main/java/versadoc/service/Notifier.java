package versadoc.service;

import versadoc.Config;
import versadoc.adapters.MailSender;
import versadoc.db.Db;
import versadoc.web.Http.Principal;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Уведомления участников рабочего пространства о публикации версии. Отправка выполняется после фиксации транзакции; сбой не отменяет публикацию. */
public final class Notifier {
    private final Db db;
    private final MailSender mail;
    private final Config cfg;
    private final ExecutorService exec = Executors.newSingleThreadExecutor(r -> { Thread t = new Thread(r, "notifier"); t.setDaemon(true); return t; });

    public Notifier(Db db, MailSender mail, Config cfg) { this.db = db; this.mail = mail; this.cfg = cfg; }

    public void versionPublished(Principal by, long documentId, long workspaceId, String title, String number, long versionId) {
        exec.submit(() -> {
            try {
                List<String> to = db.tx(c -> Db.list(c, "SELECT DISTINCT u.email FROM workspace_members m JOIN users u ON u.user_id = m.user_id "
                        + "WHERE m.workspace_id = ? AND u.is_active AND u.user_id <> ?", rs -> rs.getString(1), workspaceId, by.userId()));
                int sent = 0, failed = 0;
                String subject = "VersaDoc: опубликована версия " + number + " документа «" + title + "»";
                String body = "Автор " + by.fullName() + " опубликовал версию " + number + " документа «" + title + "».\n\nОткрыть документ: "
                        + cfg.publicUrl() + "/#/documents/" + documentId + "\n";
                if (mail.enabled()) {
                    for (String addr : to) {
                        try { mail.send(addr, subject, body); sent++; }
                        catch (MailSender.MailException e) { failed++; }
                    }
                }
                final int s = sent, f = failed;
                Map<String, Object> det = new LinkedHashMap<>();
                det.put("recipients", to.size()); det.put("sent", s); det.put("failed", f);
                if (!mail.enabled()) det.put("note", "SMTP не настроен");
                String action = !mail.enabled() ? "NOTIFICATION_SKIPPED" : f > 0 ? "NOTIFICATION_FAILED" : "NOTIFICATION_SENT";
                db.tx(c -> { Audit.log(c, null, action, "document_version", versionId, det); return null; });
            } catch (Exception e) {
                System.err.println("Ошибка уведомления: " + e.getMessage());
            }
        });
    }

    /** Ожидание завершения отправленных уведомлений (для тестов и остановки). */
    public void drain() {
        try { exec.submit(() -> { }).get(); } catch (Exception ignored) { /* ничего */ }
    }
}
