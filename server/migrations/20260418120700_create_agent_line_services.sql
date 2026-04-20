-- +goose Up
-- +goose StatementBegin
CREATE TABLE agent_line_services (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    agent_line_id  uuid NOT NULL REFERENCES agent_lines(id) ON DELETE CASCADE,
    service_id     uuid NOT NULL REFERENCES services(id) ON DELETE CASCADE,
    enabled        boolean NOT NULL DEFAULT true,
    granted_by     uuid REFERENCES admin_users(id) ON DELETE SET NULL,
    granted_at     timestamptz NOT NULL DEFAULT now(),
    notes          text,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT agent_line_services_unique UNIQUE (agent_line_id, service_id)
);

CREATE INDEX idx_als_service_id ON agent_line_services (service_id);

CREATE TRIGGER trg_agent_line_services_updated_at
    BEFORE UPDATE ON agent_line_services
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DROP TRIGGER IF EXISTS trg_agent_line_services_updated_at ON agent_line_services;
DROP INDEX IF EXISTS idx_als_service_id;
DROP TABLE IF EXISTS agent_line_services;
-- +goose StatementEnd
