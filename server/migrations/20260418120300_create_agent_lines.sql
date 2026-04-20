-- +goose Up
-- +goose StatementBegin
CREATE TABLE agent_lines (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code        varchar(32) NOT NULL UNIQUE,
    name        varchar(128) NOT NULL,
    contact     varchar(255),
    enabled     boolean NOT NULL DEFAULT true,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    -- code must be alphanumeric (used for subdomain {code}.domain.com)
    CONSTRAINT agent_lines_code_format_chk CHECK (code ~ '^[A-Za-z0-9]+$')
);

CREATE TRIGGER trg_agent_lines_updated_at
    BEFORE UPDATE ON agent_lines
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DROP TRIGGER IF EXISTS trg_agent_lines_updated_at ON agent_lines;
DROP TABLE IF EXISTS agent_lines;
-- +goose StatementEnd
