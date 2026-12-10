CREATE TABLE login_guard_state (
    email_hash    char(64) PRIMARY KEY CHECK (email_hash ~ '^[0-9a-f]{64}$'),
    failures      integer NOT NULL DEFAULT 0 CHECK (failures >= 0),
    locked_until  timestamptz,
    updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE assistant_rate_events (
    user_id      bigint NOT NULL REFERENCES users (user_id) ON DELETE CASCADE,
    occurred_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_assistant_rate_events_user_time ON assistant_rate_events (user_id, occurred_at);
CREATE INDEX ix_assistant_rate_events_time ON assistant_rate_events (occurred_at);
