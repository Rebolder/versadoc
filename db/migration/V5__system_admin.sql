ALTER TABLE users ADD COLUMN is_system_admin boolean NOT NULL DEFAULT false;
UPDATE users u SET is_system_admin = true
WHERE EXISTS (
    SELECT 1 FROM workspace_members m
    JOIN workspaces w ON w.workspace_id = m.workspace_id
    JOIN roles r ON r.role_id = m.role_id
    WHERE m.user_id = u.user_id AND w.name = 'Администрирование' AND r.code = 'admin'
);
