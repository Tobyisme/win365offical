-- +goose Up
-- +goose StatementBegin
CREATE TABLE users (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    line_user_id  varchar(64) NOT NULL UNIQUE,
    display_name  varchar(128),
    picture_url   text,
    agent_line_id uuid REFERENCES agent_lines(id) ON DELETE RESTRICT,
    bound_at      timestamptz,
    enabled       boolean NOT NULL DEFAULT true,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_users_agent_line_id ON users (agent_line_id);

CREATE TRIGGER trg_users_updated_at
    BEFORE UPDATE ON users
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DROP TRIGGER IF EXISTS trg_users_updated_at ON users;
DROP INDEX IF EXISTS idx_users_agent_line_id;
DROP TABLE IF EXISTS users;
-- +goose StatementEnd
