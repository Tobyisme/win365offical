-- +goose Up
-- +goose StatementBegin
CREATE TABLE admin_action_audit (
    id            bigserial PRIMARY KEY,
    created_at    timestamptz NOT NULL DEFAULT now(),
    admin_id      uuid NOT NULL REFERENCES admin_users(id) ON DELETE RESTRICT,
    actor_scope   text NOT NULL,                            -- 'platform' | 'agent_line'
    agent_line_id uuid NULL REFERENCES agent_lines(id) ON DELETE RESTRICT,
    action        text NOT NULL,                            -- e.g. 'user.delete', 'agent_line.create'
    resource_type text NOT NULL,                            -- e.g. 'user', 'agent_line', 'service'
    resource_id   text NULL,                                -- UUID or free-form identifier
    "before"      jsonb NULL,
    "after"       jsonb NULL,
    ip            inet NULL,
    user_agent    text NULL,
    request_id    text NULL
);

CREATE INDEX idx_admin_action_audit_created
    ON admin_action_audit (created_at DESC);

CREATE INDEX idx_admin_action_audit_admin
    ON admin_action_audit (admin_id, created_at DESC);

CREATE INDEX idx_admin_action_audit_agent_line
    ON admin_action_audit (agent_line_id, created_at DESC)
    WHERE agent_line_id IS NOT NULL;

CREATE INDEX idx_admin_action_audit_action
    ON admin_action_audit (action, created_at DESC);
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DROP INDEX IF EXISTS idx_admin_action_audit_action;
DROP INDEX IF EXISTS idx_admin_action_audit_agent_line;
DROP INDEX IF EXISTS idx_admin_action_audit_admin;
DROP INDEX IF EXISTS idx_admin_action_audit_created;
DROP TABLE IF EXISTS admin_action_audit;
-- +goose StatementEnd
