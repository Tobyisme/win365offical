-- +goose Up
-- +goose StatementBegin

-- Extend services with admin-proxy metadata. When has_agent_admin is true, the
-- win369 Go backend will expose /api/agent/services/:code/* as a reverse proxy
-- to agent_admin_base_url, injecting X-Agent-Scope. auth_token is the shared
-- upstream ADMIN_TOKEN (never leaves the Go process).
ALTER TABLE services
    ADD COLUMN has_agent_admin        boolean NOT NULL DEFAULT false,
    ADD COLUMN agent_admin_base_url   text,
    ADD COLUMN agent_admin_auth_token text;

-- Per-agent-line admin grants. Distinct from agent_line_services (which gates
-- USER launch access); this table decides whether the agent-line's internal
-- admin backend shows the service's admin tabs and whether the proxy accepts
-- calls for this (line, service) pair. Revoking the grant immediately hides
-- the tabs and denies new proxy calls.
CREATE TABLE service_agent_admin_grants (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    agent_line_id  uuid NOT NULL REFERENCES agent_lines(id) ON DELETE CASCADE,
    service_id     uuid NOT NULL REFERENCES services(id) ON DELETE CASCADE,
    granted_by     uuid REFERENCES admin_users(id) ON DELETE SET NULL,
    granted_at     timestamptz NOT NULL DEFAULT now(),
    notes          text,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT service_agent_admin_grants_unique UNIQUE (agent_line_id, service_id)
);

CREATE INDEX idx_saag_service_id ON service_agent_admin_grants (service_id);
CREATE INDEX idx_saag_agent_line_id ON service_agent_admin_grants (agent_line_id);

CREATE TRIGGER trg_service_agent_admin_grants_updated_at
    BEFORE UPDATE ON service_agent_admin_grants
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DROP TRIGGER IF EXISTS trg_service_agent_admin_grants_updated_at ON service_agent_admin_grants;
DROP INDEX IF EXISTS idx_saag_agent_line_id;
DROP INDEX IF EXISTS idx_saag_service_id;
DROP TABLE IF EXISTS service_agent_admin_grants;

ALTER TABLE services
    DROP COLUMN IF EXISTS agent_admin_auth_token,
    DROP COLUMN IF EXISTS agent_admin_base_url,
    DROP COLUMN IF EXISTS has_agent_admin;
-- +goose StatementEnd
