-- +goose Up
-- +goose StatementBegin
CREATE TABLE user_service_access (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    service_id   uuid NOT NULL REFERENCES services(id) ON DELETE CASCADE,
    enabled      boolean NOT NULL DEFAULT true,
    granted_by   uuid REFERENCES admin_users(id) ON DELETE SET NULL,
    granted_at   timestamptz NOT NULL DEFAULT now(),
    expires_at   timestamptz,
    notes        text,
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT user_service_access_unique UNIQUE (user_id, service_id)
);

CREATE INDEX idx_usa_service_id ON user_service_access (service_id);
CREATE INDEX idx_usa_user_enabled ON user_service_access (user_id, enabled);

CREATE TRIGGER trg_user_service_access_updated_at
    BEFORE UPDATE ON user_service_access
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DROP TRIGGER IF EXISTS trg_user_service_access_updated_at ON user_service_access;
DROP INDEX IF EXISTS idx_usa_user_enabled;
DROP INDEX IF EXISTS idx_usa_service_id;
DROP TABLE IF EXISTS user_service_access;
-- +goose StatementEnd
