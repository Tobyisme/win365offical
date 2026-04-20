-- +goose Up
-- +goose StatementBegin
CREATE TABLE services (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code          varchar(64) NOT NULL UNIQUE,
    name          varchar(128) NOT NULL,
    description   text,
    service_type  service_type NOT NULL,
    sso_mode      sso_mode NOT NULL,
    launch_url    text NOT NULL,
    icon_url      text,
    enabled       boolean NOT NULL DEFAULT true,
    sort_order    int NOT NULL DEFAULT 0,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_services_enabled_sort ON services (enabled, sort_order);

CREATE TRIGGER trg_services_updated_at
    BEFORE UPDATE ON services
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DROP TRIGGER IF EXISTS trg_services_updated_at ON services;
DROP INDEX IF EXISTS idx_services_enabled_sort;
DROP TABLE IF EXISTS services;
-- +goose StatementEnd
