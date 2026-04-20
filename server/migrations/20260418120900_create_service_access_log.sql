-- +goose Up
-- +goose StatementBegin
CREATE TABLE service_access_log (
    id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id        uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    service_id     uuid NOT NULL REFERENCES services(id) ON DELETE RESTRICT,
    agent_line_id  uuid NOT NULL REFERENCES agent_lines(id) ON DELETE RESTRICT,
    launched_at    timestamptz NOT NULL DEFAULT now(),
    ip             inet,
    user_agent     text,
    success        boolean NOT NULL,
    error_code     varchar(32),
    error_msg      text
);

CREATE INDEX idx_sal_user_launched    ON service_access_log (user_id, launched_at DESC);
CREATE INDEX idx_sal_service_launched ON service_access_log (service_id, launched_at DESC);
CREATE INDEX idx_sal_agent_launched   ON service_access_log (agent_line_id, launched_at DESC);
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DROP INDEX IF EXISTS idx_sal_agent_launched;
DROP INDEX IF EXISTS idx_sal_service_launched;
DROP INDEX IF EXISTS idx_sal_user_launched;
DROP TABLE IF EXISTS service_access_log;
-- +goose StatementEnd
