-- +goose Up
-- +goose StatementBegin
ALTER TABLE services
    ADD COLUMN maintenance boolean NOT NULL DEFAULT false,
    ADD COLUMN deleted_at  timestamptz;

CREATE INDEX idx_services_deleted ON services (deleted_at);
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DROP INDEX IF EXISTS idx_services_deleted;

ALTER TABLE services
    DROP COLUMN IF EXISTS deleted_at,
    DROP COLUMN IF EXISTS maintenance;
-- +goose StatementEnd
