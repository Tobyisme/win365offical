-- +goose Up
-- +goose StatementBegin
CREATE TABLE admin_users (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email          varchar(255) NOT NULL UNIQUE,
    password_hash  varchar(255) NOT NULL,
    display_name   varchar(128) NOT NULL,
    scope          admin_scope NOT NULL,
    agent_line_id  uuid REFERENCES agent_lines(id) ON DELETE RESTRICT,
    enabled        boolean NOT NULL DEFAULT true,
    last_login_at  timestamptz,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT admin_users_scope_line_chk CHECK (
        (scope = 'platform'   AND agent_line_id IS NULL)
     OR (scope = 'agent_line' AND agent_line_id IS NOT NULL)
    )
);

CREATE INDEX idx_admin_users_agent_line_id ON admin_users (agent_line_id);

CREATE TRIGGER trg_admin_users_updated_at
    BEFORE UPDATE ON admin_users
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DROP TRIGGER IF EXISTS trg_admin_users_updated_at ON admin_users;
DROP INDEX IF EXISTS idx_admin_users_agent_line_id;
DROP TABLE IF EXISTS admin_users;
-- +goose StatementEnd
